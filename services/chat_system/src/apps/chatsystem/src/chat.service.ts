import { randomBytes } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Logger
} from '@nestjs/common';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Express } from 'express';
import { PrismaService } from './prisma.service';
import { KafkaService } from './kafka.service';
import { UserCheckService, parseId } from './auth-check.service';
import { PresenceReader } from './presence-reader.service';

class chat_service_log {
  private readonly logger = new Logger();
  constructor(place: string) {
    this.logger.log(`======== ${place}==================`);
  }
  log(param: any) : void {
    this.logger.log(param);
  };
}




const randomCode = () => randomBytes(6).toString('base64url');

function shortAgo(d: Date) {
  const mins = Math.floor((Date.now() - d.getTime()) / 60_000);
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.floor(hrs / 24)}d`;
}

const TOPICS = { messages: 'messages', presence: 'presence', voice: 'voice_state' } as const;

const s = (v: bigint | number | string | null | undefined) =>
  v == null ? undefined : String(v);

/** BigInt-safe shaping of a Message row for the wire. Never include userTagId. */
const shapeMessage = (m: any) => ({
  id: s(m.messageId),
  channelId: s(m.channelId ?? m.dmChannelId),
  senderId: s(m.authorId),
  senderName: m.author?.username ?? 'Unknown',
  avatarUrl: m.author?.avatarUrl ?? null,
  message: m.content,
  createdAt: m.createdAt.toISOString(),
  editedAt: m.editedAt ? m.editedAt.toISOString() : null,
  attachments: (m.files ?? []).map((f: any) => ({
    id: s(f.fileId), name: f.name, size: f.size, type: f.type, url: `/api/files/${s(f.fileId)}`,
  })),
  replyTo: m.replyTo ? {
    id: s(m.replyTo.messageId),
    senderName: m.replyTo.author?.username ?? 'Unknown',
    message: m.replyTo.content,
  } : null,
  reactions: Object.values((m.reactions ?? []).reduce((groups: Record<string, string[]>, r: any) => {
    (groups[r.emoji] ??= []).push(s(r.userId)!);
    return groups;
  }, {})).map((userIds: any, index: number) => ({
    emoji: [...new Set((m.reactions ?? []).map((r: any) => r.emoji))][index], userIds,
  })),
});

@Injectable()
export class ChatService {
  private readonly uploadDir = process.env.UPLOAD_DIR ?? join(process.cwd(), 'data', 'uploads');

  constructor(
    private readonly prisma: PrismaService,
    private readonly kafka: KafkaService,
    private readonly userCheck: UserCheckService,
    private readonly presenceReader: PresenceReader,
  ) {}

  private readonly messageInclude = {
    author: { select: { username: true, avatarUrl: true } },
    files: true,
    reactions: true,
    replyTo: { include: { author: { select: { username: true } } } },
  } as const;

  // ---------- identity helpers ----------
  /**
   * Caller identity. Input = userTagId (secret hash from client).
   * Output = internal numeric User.userId. 401 on fail.
   */
  private async uid(userTagId: string): Promise<bigint> {
    return (await this.userCheck.requireUser(userTagId)).userId;
  }

  async getMe(userTagId: string) {
    const id = await this.uid(userTagId);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { userId: id } });
    return {
      id: s(user.userId), username: user.username, avatarUrl: user.avatarUrl,
      roleTitle: user.roleTitle, currentActivity: user.currentActivity,
    };
  }

  private shapeCollective(g: any) {
    return {
      id: s(g.guildId), name: g.name, iconUrl: g.iconUrl ?? null,
      ownerId: s(g.ownerId), memberCount: g.memberCount, maxMembers: 20,
    };
  }

  /** Target user (public numeric id, not the caller): 400 / 404. */
  private async targetUser(id: string, name = 'id'): Promise<bigint> {
    const uid = parseId(id, name);
    const u = await this.prisma.user.findUnique({
      where: { userId: uid },
      select: { userId: true },
    });
    if (!u) throw new NotFoundException('User not found');
    return uid;
  }

  // ---------- users ----------
  async getUsers(userTagId: string) {
    const uid = await this.uid(userTagId);
    const users = await this.prisma.user.findMany({
      where: { userId: uid },
      select: { userId: true, username: true },
    });
    return users.map((u) => ({ id: s(u.userId), name: u.username, username: u.username }));
  }

  async getUser(id: string, userTagId: string) {
    const uid = parseId(id, 'id');
    const callerId = await this.uid(userTagId);
    if (uid !== callerId) throw new ForbiddenException('Cannot read another user');
    const user = await this.prisma.user.findUnique({ where: { userId: uid } });
    if (!user) throw new NotFoundException('User not found');
    return {
      id: s(user.userId),
      name: user.username,
      username: user.username,
      avatarUrl: user.avatarUrl,
      roleTitle: user.roleTitle,
      currentActivity: user.currentActivity,
      subject: user.currentActivity,
      status: user.lastPresence ?? 'offline',
      // ! userTagId intentionally omitted
    };
  }

  /** Caller must be the user being edited. */
  async updateUser(
    id: string,
    userTagId: string,
    data: { name?: string; roleTitle?: string; currentActivity?: string; avatarUrl?: string },
  ) {
    const callerId = await this.uid(userTagId);
    const targetId = parseId(id, 'id');
    if (callerId !== targetId) throw new ForbiddenException('Cannot edit another user');
    await this.prisma.user.update({
      where: { userId: targetId },
      data: {
        username: data.name || undefined,
        roleTitle: data.roleTitle || undefined,
        currentActivity: data.currentActivity || undefined,
        avatarUrl: data.avatarUrl || undefined,
      },
    });
    return this.getUser(String(targetId), userTagId);
  }

  // ---------- guilds ("collectives") ----------
  /** every channel in a guild that isn't a category, with last message info */
  private guildChannels(guildId: bigint) {
    return this.prisma.channel.findMany({
      where: { guildId, type: { not: 'CATEGORY' } },
      orderBy: { position: 'asc' },
      include: {
        _count: { select: { messages: true } },
        messages: { orderBy: { messageId: 'desc' }, take: 1, include: { author: { select: { username: true } } } },
      },
    });
  }

  private shapeRoom(c: any, memberCount: number, isMember: boolean) {
    const last = c.messages?.[0];
    return {
      id: s(c.channelId),
      channelId: s(c.channelId),
      collectiveId: s(c.guildId),
      name: c.name,
      topic: c.topic ?? '',
      icon: c.icon ?? 'tag',
      type: c.type,
      capacity: c.capacity,
      memberCount,
      messageCount: c._count?.messages ?? 0,
      isMember,
      lastMessage: last ? `${last.author?.username ?? 'Unknown'}: ${last.content}` : null,
      lastActiveAt: last ? last.createdAt.toISOString() : null,
    };
  }

  async getCollectives(userTagId: string) {
    const uid = await this.uid(userTagId);
    const memberships = await this.prisma.member.findMany({
      where: { userId: uid },
      select: { guildId: true },
    });
    const guildIds = memberships.map((m) => m.guildId);
    if (!guildIds.length) return [];
    const guilds = await this.prisma.guild.findMany({
      where: { guildId: { in: guildIds } },
      include: { owner: { select: { username: true } } },
      orderBy: { guildId: 'asc' },
    });
    const out = [];
    for (const g of guilds) {
      const channels = await this.guildChannels(g.guildId);
      out.push({
        ...this.shapeCollective(g),
      });
    }
    return out;
  }

  async createCollective(userTagId: string, name: string) {
    const uid = await this.uid(userTagId);
    const trimmed = name?.trim() ?? '';
    if (!trimmed || trimmed.length > 50) throw new BadRequestException('Collective name must be 1-50 characters');
    const guild = await this.prisma.guild.create({
      data: {
        name: trimmed,
        ownerId: uid,
        memberCount: 1,
        members: { create: [{ userId: uid }] },
        channels: { create: [{ name: 'general', topic: 'General discussion' }] },
      },
    });
    await this.publishMembership([uid]);
    return this.shapeCollective(guild);
  }

  async getCollectiveRooms(collectiveId: string, userTagId: string) {
    const uid = await this.uid(userTagId);
    const gid = parseId(collectiveId, 'collectiveId');
    const guild = await this.prisma.guild.findUnique({ where: { guildId: gid } });
    if (!guild) throw new NotFoundException('Collective not found');
    const isMember = !!(await this.prisma.member.findUnique({
      where: { guildId_userId: { guildId: gid, userId: uid } },
    }));
    if (!isMember) throw new ForbiddenException('Not a member of this collective');
    const channels = await this.guildChannels(gid);
    return channels.filter((c) => c.type === 'TEXT').map((c) => this.shapeRoom(c, guild.memberCount, isMember));
  }

  async createCollectiveRoom(
    collectiveId: string,
    userTagId: string,
    data: { name: string; topic?: string; capacity?: number; icon?: string; type?: string },
  ) {
    const uid = await this.uid(userTagId);
    const gid = parseId(collectiveId, 'collectiveId');
    const guild = await this.prisma.guild.findUnique({ where: { guildId: gid } });
    if (!guild) throw new NotFoundException('Collective not found');
    await this.assertMember(gid, uid);
    if (guild.ownerId !== uid) throw new ForbiddenException('Only the owner can create rooms');
    const name = data.name?.trim() ?? '';
    const topic = data.topic?.trim() ?? '';
    if (!name || name.length > 32 || topic.length > 120) throw new BadRequestException('Room name or topic is invalid');
    if (data.type === 'VOICE') throw new BadRequestException('Voice rooms are coming soon');
    const count = await this.prisma.channel.count({ where: { guildId: gid } });
    const channel = await this.prisma.channel.create({
      data: {
        guildId: gid,
        name: name.toLowerCase().replace(/\s+/g, '-'),
        topic: topic || null,
        icon: data.icon || 'tag',
        type: 'TEXT',
        capacity: Math.min(Math.max(Number(data.capacity) || 100, 2), 100_000),
        position: count,
      },
    });
    await this.publishMembershipForGuild(gid);
    return { id: s(channel.channelId), collectiveId: s(gid), name: channel.name, topic: channel.topic ?? '', type: 'TEXT' };
  }

  async deleteCollective(collectiveId: string, userTagId: string) {
    const uid = await this.uid(userTagId);
    const gid = parseId(collectiveId, 'collectiveId');
    const guild = await this.prisma.guild.findUnique({ where: { guildId: gid }, select: { ownerId: true } });
    if (!guild) throw new NotFoundException('Collective not found');
    if (guild.ownerId !== uid) throw new ForbiddenException('Only the owner can delete this collective');
    const members = await this.prisma.member.findMany({ where: { guildId: gid }, select: { userId: true } });
    await this.prisma.guild.delete({ where: { guildId: gid } });
    await this.publishMembership(members.map((m) => m.userId));
    return { ok: true };
  }

  async leaveCollective(collectiveId: string, userTagId: string) {
    const uid = await this.uid(userTagId);
    const gid = parseId(collectiveId, 'collectiveId');
    const guild = await this.prisma.guild.findUnique({ where: { guildId: gid } });
    if (!guild) throw new NotFoundException('Collective not found');
    await this.assertMember(gid, uid);
    if (guild.ownerId === uid) throw new ForbiddenException('The owner cannot leave. Delete the collective instead.');
    await this.prisma.$transaction([
      this.prisma.member.delete({ where: { guildId_userId: { guildId: gid, userId: uid } } }),
      this.prisma.guild.update({ where: { guildId: gid }, data: { memberCount: { decrement: 1 } } }),
    ]);
    const members = await this.prisma.member.findMany({ where: { guildId: gid }, select: { userId: true } });
    await this.publishMembership([uid, ...members.map((m) => m.userId)]);
    return { ok: true };
  }

  async deleteRoom(roomId: string, userTagId: string) {
    const uid = await this.uid(userTagId);
    const cid = parseId(roomId, 'roomId');
    const room = await this.prisma.channel.findUnique({ where: { channelId: cid } });
    if (!room) throw new ForbiddenException('No access');
    const guild = await this.prisma.guild.findUnique({ where: { guildId: room.guildId } });
    if (!guild || guild.ownerId !== uid) throw new ForbiddenException('Only the owner can delete this room');
    const members = await this.prisma.member.findMany({ where: { guildId: room.guildId }, select: { userId: true } });
    await this.prisma.channel.delete({ where: { channelId: cid } });
    await this.publishMembership(members.map((m) => m.userId));
    return { ok: true };
  }

  // ---------- membership / invites ----------
  private async assertMember(guildId: bigint, userId: bigint) {
    const ok = await this.prisma.member.findUnique({
      where: { guildId_userId: { guildId, userId } },
    });
    if (!ok) throw new ForbiddenException('Not a member of this collective');
  }

  private async publishMembership(userIds: bigint[]) {
    const ids = [...new Set(userIds.map((id) => BigInt(id)))];
    const users = await this.prisma.user.findMany({ where: { userId: { in: ids } }, select: { userId: true, userTagId: true } });
    await Promise.all(users.map((user) => this.kafka.publish('membership', `user:${user.userId}`, {
      user_id: String(user.userId), user_tag_id: user.userTagId,
    })));
  }

  private async publishMembershipForGuild(guildId: bigint) {
    const members = await this.prisma.member.findMany({ where: { guildId }, select: { userId: true } });
    await this.publishMembership(members.map((m) => m.userId));
  }

  // async joinRoom(roomId: string, userTagId: string) {
  //   const uid = await this.uid(userTagId);
  //   const cid = parseId(roomId, 'roomId');
  //   const channel = await this.prisma.channel.findUnique({ where: { channelId: cid } });
  //   if (!channel) throw new NotFoundException('Room not found');
  //   const member = await this.prisma.member.findUnique({
  //     where: { guildId_userId: { guildId: channel.guildId, userId: uid } },
  //   });
  //   if (!member) {
  //     await this.prisma.$transaction([
  //       this.prisma.member.create({ data: { guildId: channel.guildId, userId: uid } }),
  //       this.prisma.guild.update({
  //         where: { guildId: channel.guildId },
  //         data: { memberCount: { increment: 1 } },
  //       }),
  //     ]);
  //   }
  //   return { ok: true, collectiveId: s(channel.guildId) };
  // }

  async createInvite(collectiveId: string, userTagId: string) {
    const uid = await this.uid(userTagId);
    const gid = parseId(collectiveId, 'collectiveId');
    await this.assertMember(gid, uid);
    const guild = await this.prisma.guild.findUniqueOrThrow({ where: { guildId: gid } });
    if (guild.memberCount >= 20) throw new ConflictException(`${guild.name} is full (20/20)`);
    const invite = await this.prisma.invite.create({
      data: { guildId: gid, code: randomCode(), createdById: uid },
    });
    return { code: invite.code };
  }

  async joinByInvite(token: string, userTagId: string) {
    const uid = await this.uid(userTagId);
    const invite = await this.prisma.invite.findUnique({ where: { code: String(token ?? '') } });
    if (!invite) throw new NotFoundException('This invite code is not valid');
    const existing = await this.prisma.member.findUnique({
      where: { guildId_userId: { guildId: invite.guildId, userId: uid } },
    });
    if (!existing) {
      try {
        await this.prisma.$transaction(async (tx) => {
          const guild = await tx.guild.updateMany({
            where: { guildId: invite.guildId, memberCount: { lt: 20 } },
            data: { memberCount: { increment: 1 } },
          });
          if (guild.count !== 1) {
            const full = await tx.guild.findUniqueOrThrow({ where: { guildId: invite.guildId }, select: { name: true } });
            throw new ConflictException(`${full.name} is full`);
          }
          await tx.member.create({ data: { guildId: invite.guildId, userId: uid } });
        });
      } catch (error) {
        if (error instanceof ConflictException) throw error;
        throw error;
      }
    }
    const guild = await this.prisma.guild.findUniqueOrThrow({ where: { guildId: invite.guildId } });
    const members = await this.prisma.member.findMany({ where: { guildId: invite.guildId }, select: { userId: true } });
    await this.publishMembership(members.map((m) => m.userId));
    return this.shapeCollective(guild);
  }

  // ---------- messages ----------
  /**
   * Resolve a room id against BOTH channel tables. Missing room -> 403
   * (same as no access) so ids can't be probed.
   */
  private async resolveChannel(cid: bigint) {
    const guildChannel = await this.prisma.channel.findUnique({ where: { channelId: cid } });
    if (guildChannel) return { kind: 'guild' as const, channel: guildChannel };
    const dmChannel = await this.prisma.directChannel.findUnique({ where: { channelId: cid } });
    if (dmChannel) return { kind: 'dm' as const, channel: dmChannel };
    throw new ForbiddenException('No access');
  }

  /** Membership check that works for guild channels and DM channels alike. */
  private async assertCanReadChannel(channelId: bigint, userId: bigint) {
    const resolved = await this.resolveChannel(channelId);
    if (resolved.kind === 'guild') {
      await this.assertMember(resolved.channel.guildId, userId);
    } else {
      const isMember = await this.prisma.directChannelMember.findFirst({
        where: { channelId, userId },
        select: { channelId: true },
      });
      if (!isMember) throw new ForbiddenException('Not a member of this conversation');
    }
    return resolved;
  }

  async getRoomMessages(roomId: string, userTagId: string, limit = 50, before?: string) {
    const uid = await this.uid(userTagId);
    const cid = parseId(roomId, 'roomId');
    const beforeId = before ? parseId(before, 'before') : undefined;
    const resolved = await this.assertCanReadChannel(cid, uid);
    const take = Math.min(Math.max(Number(limit) || 50, 1), 100);
    const messages = await this.prisma.message.findMany({
      where: {
        ...(resolved.kind === 'guild' ? { channelId: cid } : { dmChannelId: cid }),
        ...(beforeId !== undefined ? { messageId: { lt: beforeId } } : {}),
      },
      orderBy: { messageId: 'desc' },
      take: take + 1,
      include: this.messageInclude,
    });
    const hasMore = messages.length > take;
    return {
      items: messages.slice(0, take).reverse().map(shapeMessage),
      hasMore,
    };
  }

  /** Guild channels only (used by the roster endpoint). */
  private async assertGuildChannel(channelId: bigint, userId: bigint) {
    const resolved = await this.resolveChannel(channelId);
    if (resolved.kind !== 'guild') throw new ForbiddenException('No access');
    await this.assertMember(resolved.channel.guildId, userId);
    return resolved.channel;
  }

  /** Public entry: caller identified by userTagId. */
  async createRoomMessage(roomId: string, userTagId: string, content: string, replyToId?: string, files: Express.Multer.File[] = []) {
    const uid = await this.uid(userTagId);
    const cid = parseId(roomId, 'roomId');
    return this.postMessage(uid, cid, content, replyToId, files);
  }

  /** Internal: identity already verified. validate -> persist -> publish to Kafka. */
  private async postMessage(uid: bigint, cid: bigint, content: string, replyToId?: string, files: Express.Multer.File[] = []) {
    const text = String(content ?? '').trim();
    if (!text && files.length === 0) throw new BadRequestException('Empty message');
    if (text.length > 4000) throw new BadRequestException('Message too long');
    if (files.length > 5) throw new BadRequestException('A message can contain at most 5 files');
    const resolved = await this.assertCanReadChannel(cid, uid);
    const replyId = replyToId ? parseId(replyToId, 'replyToId') : undefined;
    if (replyId) {
      const original = await this.prisma.message.findUnique({ where: { messageId: replyId }, select: { channelId: true, dmChannelId: true } });
      if (!original || (original.channelId ?? original.dmChannelId) !== cid) throw new BadRequestException('Reply must belong to this channel');
    }
    await mkdir(this.uploadDir, { recursive: true });
    const stored = files.map((file) => this.validateUpload(file));
    await Promise.all(stored.map((file, index) => writeFile(file.path, files[index].buffer)));

    const message = await this.prisma.message.create({
      data: {
        ...(resolved.kind === 'guild' ? { channelId: cid } : { dmChannelId: cid }),
        authorId: uid,
        content: text,
        replyToId: replyId,
        files: stored.length ? { create: stored.map((f) => ({ name: f.name, size: f.size, type: f.type, path: f.path })) } : undefined,
      },
      include: this.messageInclude,
    });

    const payload = {
      channel_id: String(cid),
      ...(resolved.kind === 'guild' ? { guild_id: String(resolved.channel.guildId) } : {}),
      message_id: String(message.messageId),
      type: 'MESSAGE_CREATE',
      message: shapeMessage(message),
    };
    // fire-and-forget; ordering guaranteed by partition key = channel_id
    void this.kafka.publish(TOPICS.messages, `channel:${cid}`, payload);

    return shapeMessage(message);
  }

  async editMessage(messageId: string, userTagId: string, content: string) {
    const uid = await this.uid(userTagId);
    const mid = parseId(messageId, 'messageId');
    const text = String(content ?? '').trim();
    if (!text) throw new BadRequestException('Empty message');
    if (text.length > 4000) throw new BadRequestException('Message too long');

    const message = await this.prisma.message.findUnique({ where: { messageId: mid } });
    if (!message) throw new NotFoundException('Message not found');
    if (message.authorId !== uid) throw new ForbiddenException('You can only edit your own messages');

    const updated = await this.prisma.message.update({
      where: { messageId: mid },
      data: { content: text, editedAt: new Date() },
      include: this.messageInclude,
    });
    const messageChannelId = message.channelId ?? message.dmChannelId;
    void this.kafka.publish(TOPICS.messages, `channel:${messageChannelId}`, {
      channel_id: String(messageChannelId),
      message_id: String(mid),
      type: 'MESSAGE_UPDATE', message: shapeMessage(updated),
    });
    return shapeMessage(updated);
  }

  async deleteMessage(messageId: string, userTagId: string) {
    const uid = await this.uid(userTagId);
    const mid = parseId(messageId, 'messageId');

    const message = await this.prisma.message.findUnique({ where: { messageId: mid } });
    if (!message) throw new NotFoundException('Message not found');
    if (message.authorId !== uid) throw new ForbiddenException('You can only delete your own messages');

    await this.prisma.message.delete({ where: { messageId: mid } });
    const messageChannelId = message.channelId ?? message.dmChannelId;
    void this.kafka.publish(TOPICS.messages, `channel:${messageChannelId}`, {
      channel_id: String(messageChannelId),
      message_id: String(mid),
      type: 'MESSAGE_DELETE',
      timestamp: new Date().toISOString(),
    });
    return { ok: true };
  }

  private validateUpload(file: Express.Multer.File) {
    const allowed: Record<string, string> = {
      png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
      pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown', zip: 'application/zip',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    };
    const extension = file.originalname.split('.').pop()?.toLowerCase() ?? '';
    const type = allowed[extension];
    if (!type) throw new BadRequestException(`${file.originalname}: this file type is not allowed`);
    if (file.size > 10 * 1024 * 1024) throw new BadRequestException(`${file.originalname}: file is too large`);
    const id = randomBytes(16).toString('hex');
    return { name: file.originalname, size: file.size, type, path: join(this.uploadDir, id) };
  }

  async getFile(fileId: string, userTagId: string) {
    const uid = await this.uid(userTagId);
    const id = parseId(fileId, 'fileId');
    const file = await this.prisma.file.findUnique({ where: { fileId: id }, include: { message: true } });
    if (!file) throw new NotFoundException('File not found');
    await this.assertCanReadChannel(file.message.channelId ?? file.message.dmChannelId!, uid);
    return file;
  }

  async toggleReaction(messageId: string, userTagId: string, emoji: string) {
    const uid = await this.uid(userTagId);
    if (!emoji || emoji.length > 16) throw new BadRequestException('Emoji must be 1-16 characters');
    const mid = parseId(messageId, 'messageId');
    const message = await this.prisma.message.findUnique({ where: { messageId: mid } });
    if (!message) throw new NotFoundException('Message not found');
    const channelId = message.channelId ?? message.dmChannelId;
    await this.assertCanReadChannel(channelId!, uid);
    const existing = await this.prisma.reaction.findUnique({ where: { messageId_userId_emoji: { messageId: mid, userId: uid, emoji } } });
    if (existing) await this.prisma.reaction.delete({ where: { reactionId: existing.reactionId } });
    else await this.prisma.reaction.create({ data: { messageId: mid, userId: uid, emoji } });
    const updated = await this.prisma.message.findUniqueOrThrow({ where: { messageId: mid }, include: this.messageInclude });
    void this.kafka.publish(TOPICS.messages, `channel:${channelId}`, { channel_id: String(channelId), message_id: String(mid), type: 'MESSAGE_UPDATE', message: shapeMessage(updated) });
    return shapeMessage(updated).reactions;
  }

  // ---------- roster / presence ----------
  async getRoomMembers(roomId: string, userTagId: string) {
    const uid = await this.uid(userTagId);
    const cid = parseId(roomId, 'roomId');
    const channel = await this.assertGuildChannel(cid, uid);
    const members = await this.prisma.member.findMany({
      where: { guildId: channel.guildId },
      include: {
        user: {
          select: {
            username: true,
            avatarUrl: true,
            roleTitle: true,
            currentActivity: true,
            lastPresence: true,
          },
        },
      },
      orderBy: { joinedAt: 'asc' },
    });
    const statuses = await this.presenceReader.statuses(members.map((m) => m.userId));
    return members.map((m) => ({
      id: s(m.userId),
      userId: s(m.userId),
      username: m.user.username,
      name: m.user.username,
      nickname: m.nickname,
      avatarUrl: m.user.avatarUrl,
      roleTitle: m.user.roleTitle,
      currentActivity: m.user.currentActivity,
      status: statuses.get(String(m.userId)) ?? 'offline',
      inVoice: m.voiceChannelId != null,
      voiceChannelId: s(m.voiceChannelId),
    }));
  }

  async setPresence(userTagId: string, status: string) {
    const uid = await this.uid(userTagId);
    if (!['online', 'idle', 'dnd'].includes(status))
      throw new BadRequestException('bad status');
    await this.prisma.user.update({
      where: { userId: uid },
      data: { lastPresence: status },
    });
    void this.kafka.publish(TOPICS.presence, `user:${uid}`, {
      user_id: String(uid),
      status,
      timestamp: new Date().toISOString(),
    });
    return { ok: true };
  }

  // ---------- DMs (friend graph, direct channels) ----------
  async getDirectMessages(userTagId: string) {
    const uid = await this.uid(userTagId);
    const friendships = await this.prisma.friendship.findMany({
      where: { userId: uid },
      include: {
        friend: {
          select: {
            username: true,
            avatarUrl: true,
            roleTitle: true,
            lastPresence: true,
          },
        },
      },
    });
    const statuses = await this.presenceReader.statuses(friendships.map((f) => f.friendId));
    const out = [];
    for (const f of friendships) {
      const lo = uid < f.friendId ? uid : f.friendId;
      const hi = uid < f.friendId ? f.friendId : uid;
      const dm = await this.prisma.directChannel.findUnique({ where: { userA_userB: { userA: lo, userB: hi } } });
      if (!dm) {
        out.push({ partnerId: s(f.friendId), id: s(f.friendId), name: f.friend.username, username: f.friend.username, avatarUrl: f.friend.avatarUrl, roleTitle: f.friend.roleTitle, status: statuses.get(String(f.friendId)) ?? 'offline', channelId: null, lastMessage: null, lastActiveLabel: '', unreadCount: 0 });
        continue;
      }
      const readState = await this.prisma.directChannelMember.findUnique({ where: { channelId_userId: { channelId: dm.channelId, userId: uid } }, select: { lastReadMessageId: true } });
      const last = await this.prisma.message.findFirst({
        where: { dmChannelId: dm.channelId },
        orderBy: { messageId: 'desc' },
        include: { author: { select: { username: true } } },
      });
      const unread = await this.prisma.message.count({
        where: { dmChannelId: dm.channelId, authorId: { not: uid }, messageId: { gt: readState?.lastReadMessageId ?? 0n } },
      });
      out.push({
        partnerId: s(f.friendId),
        id: s(f.friendId),
        name: f.friend.username,
        username: f.friend.username,
        avatarUrl: f.friend.avatarUrl,
        roleTitle: f.friend.roleTitle,
        status: statuses.get(String(f.friendId)) ?? 'offline',
        channelId: s(dm.channelId),
        lastMessage: last ? `${last.authorId === uid ? 'You' : last.author.username}: ${last.content}` : null,
        lastActiveLabel: last ? shortAgo(last.createdAt) : '',
        unreadCount: unread,
      });
    }
    return out;
  }

  async getDirectMessageHistory(userTagId: string, partnerId: string) {
    const logger = new chat_service_log('getDirectMessageHistory');

    const uid = await this.uid(userTagId);
    const pid = await this.targetUser(partnerId, 'partnerId');
    
    await this.assertFriends(uid, pid);
    const dm = await this.getOrCreateDm(uid, pid);
    
    const messages = await this.prisma.message.findMany({
      where: { dmChannelId: dm.channelId },
      orderBy: { messageId: 'desc' },
      take: 51,
      include: this.messageInclude,
    });
    return {
      channelId: s(dm.channelId),
      items: messages.slice(0, 50).reverse().map(shapeMessage),
      hasMore: messages.length > 50,
    };
  }

  async markDmRead(userTagId: string, partnerId: string) {
    const uid = await this.uid(userTagId);
    const pid = await this.targetUser(partnerId, 'partnerId');
    await this.assertFriends(uid, pid);
    const lo = uid < pid ? uid : pid;
    const hi = uid < pid ? pid : uid;
    const dm = await this.prisma.directChannel.findUnique({ where: { userA_userB: { userA: lo, userB: hi } } });
    if (!dm) return { ok: true };
    const last = await this.prisma.message.findFirst({ where: { dmChannelId: dm.channelId }, orderBy: { messageId: 'desc' }, select: { messageId: true } });
    if (last) await this.prisma.directChannelMember.update({ where: { channelId_userId: { channelId: dm.channelId, userId: uid } }, data: { lastReadMessageId: last.messageId } });
    return { ok: true };
  }

  async sendDirectMessage(userTagId: string, partnerId: string, content: string) {
    const uid = await this.uid(userTagId);
    const pid = await this.targetUser(partnerId, 'partnerId');
    await this.assertFriends(uid, pid);
    const dm = await this.getOrCreateDm(uid, pid);
    return this.postMessage(uid, dm.channelId, content);
  }

  private async getOrCreateDm(a: bigint, b: bigint) {
    if (a === b) throw new BadRequestException('Cannot DM self');
    const lo = a < b ? a : b;
    const hi = a < b ? b : a;
    let dm = await this.prisma.directChannel.findUnique({
      where: { userA_userB: { userA: lo, userB: hi } },
    });
    if (!dm) {
      try {
        dm = await this.prisma.$transaction(async (tx) => {
          const created = await tx.directChannel.create({ data: { userA: lo, userB: hi } });
          await tx.directChannelMember.createMany({ data: [{ channelId: created.channelId, userId: lo }, { channelId: created.channelId, userId: hi }] });
          return created;
        });
      } catch {
        dm = await this.prisma.directChannel.findUniqueOrThrow({ where: { userA_userB: { userA: lo, userB: hi } } });
      }
    }
    return dm;
  }

  private async assertFriends(a: bigint, b: bigint) {
    const friendship = await this.prisma.friendship.findFirst({
      where: {
        OR: [
          { userId: a, friendId: b },
          { userId: b, friendId: a },
        ],
      },
    });
    const log = new chat_service_log('assertFriends');
    log.log(friendship);
    if (!friendship) {
      throw new ForbiddenException('You must be friends to use direct messages');
  }
  }
  /** add friend both ways -> creates DM channel */
  async addFriend(userTagId: string, partnerId: string) {
    const a = await this.uid(userTagId);
    const b = await this.targetUser(partnerId, 'partnerId');
    if (a === b) throw new BadRequestException('Cannot friend self');
    await this.prisma.$transaction([
      this.prisma.friendship.upsert({
        where: { userId_friendId: { userId: a, friendId: b } },
        update: {},
        create: { userId: a, friendId: b },
      }),
      this.prisma.friendship.upsert({
        where: { userId_friendId: { userId: b, friendId: a } },
        update: {},
        create: { userId: b, friendId: a },
      }),
    ]);
    await this.getOrCreateDm(a, b);
    await this.publishMembership([a, b]);
    return { ok: true };
  }

  async removeFriend(userTagId: string, partnerId: string) {
    const a = await this.uid(userTagId);
    const b = await this.targetUser(partnerId, 'userId');
    await this.prisma.friendship.deleteMany({
      where: { OR: [{ userId: a, friendId: b }, { userId: b, friendId: a }] },
    });
    await this.publishMembership([a, b]);
    return { ok: true };
  }

  // ---------- voice signaling passthrough events ----------
  async joinVoice(channelId: string, userTagId: string) {
    const uid = await this.uid(userTagId);
    const cid = parseId(channelId, 'channelId');
    const channel = await this.prisma.channel.findUnique({ where: { channelId: cid } });
    if (!channel || channel.type !== 'VOICE') throw new BadRequestException('Not a voice channel');
    await this.assertMember(channel.guildId, uid);
    await this.prisma.member.update({
      where: { guildId_userId: { guildId: channel.guildId, userId: uid } },
      data: { voiceChannelId: cid },
    });
    void this.kafka.publish(TOPICS.voice, `guild:${channel.guildId}`, {
      user_id: String(uid),
      channel_id: String(cid),
      guild_id: String(channel.guildId),
      action: 'join',
      self_mute: false,
      self_deaf: false,
    });
    return { ok: true, sfu: process.env.SFU_URL ?? 'wss://sfu.local.example/stream' };
  }

  async leaveVoice(channelId: string, userTagId: string) {
    const uid = await this.uid(userTagId);
    const cid = parseId(channelId, 'channelId');
    const channel = await this.prisma.channel.findUnique({ where: { channelId: cid } });
    if (!channel) throw new NotFoundException('Channel not found');
    await this.prisma.member.updateMany({
      where: { guildId: channel.guildId, userId: uid, voiceChannelId: cid },
      data: { voiceChannelId: null },
    });
    void this.kafka.publish(TOPICS.voice, `guild:${channel.guildId}`, {
      user_id: String(uid),
      channel_id: String(cid),
      guild_id: String(channel.guildId),
      action: 'leave',
      self_mute: false,
      self_deaf: false,
    });
    return { ok: true };
  }

  gatewayUrl() {
    return {
      url: process.env.GATEWAY_PUBLIC_URL ?? 'ws://localhost:3001/gateway',
    };
  }
}