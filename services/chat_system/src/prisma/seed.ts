import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';

const connectionString = process.env.CHAT_DATABASE_URL ?? process.env.DATABASE_URL;
if (!connectionString) throw new Error('CHAT_DATABASE_URL or DATABASE_URL must be set');

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

const testTag = (id: number) => String(id).padStart(2, '0').repeat(32);

const userSeeds = [
  ['Sara Benali', 'Frontend mentor', 'Reviewing PRs'],
  ['Omar Tazi', 'Security lead', 'Writing CTF challenges'],
  ['Lina Haddad', 'Full-stack student', 'Building the chat page'],
  ['Youssef Amrani', 'Backend student', 'Learning NestJS'],
  ...Array.from({ length: 20 }, (_, index) => {
    const id = index + 5;
    return [`Student ${String(id).padStart(2, '0')}`, 'Student', null];
  }),
] as const;

const roomSeeds = [
  ['Web Dev Guild', 'Sara Benali', 'general', 'Anything about the web track'],
  ['Web Dev Guild', 'Sara Benali', 'react-help', 'Stuck on React? Ask here'],
  ['Security Lab', 'Omar Tazi', 'general', 'Security news and questions'],
  ['Security Lab', 'Omar Tazi', 'ctf-prep', 'Training for the next CTF'],
] as const;

const messageSeeds = [
  ['Web Dev Guild', 'general', 'Sara Benali', 'Welcome to the **Web Dev Guild**! Say hi 👋'],
  ['Web Dev Guild', 'general', 'Lina Haddad', 'Who has the slides from yesterday?'],
  ['Web Dev Guild', 'general', 'Omar Tazi', 'They are in the shared drive, folder week-3.'],
  ['Web Dev Guild', 'react-help', 'Lina Haddad', 'Why does my effect run twice in dev?'],
  ['Web Dev Guild', 'react-help', 'Sara Benali', 'StrictMode mounts twice on purpose. Clean up your effect.'],
  ['Web Dev Guild', 'react-help', 'Lina Haddad', 'That fixed it, thanks!'],
  ['Security Lab', 'general', 'Omar Tazi', 'Reminder: never commit secrets, rotate them if you do.'],
  ['Security Lab', 'general', 'Youssef Amrani', 'Is there a checklist for the security review?'],
  ['Security Lab', 'ctf-prep', 'Omar Tazi', 'Practice box is up, first flag is easy.'],
  ['Security Lab', 'ctf-prep', 'Sara Benali', 'On it after lunch.'],
] as const;

async function upsertUser(username: string, roleTitle: string, currentActivity: string | null) {
  const id = userSeeds.findIndex(([name]) => name === username) + 1;
  return prisma.user.upsert({
    where: { username },
    update: { userTagId: testTag(id), roleTitle, currentActivity },
    create: { username, userTagId: testTag(id), roleTitle, currentActivity },
  });
}

async function upsertGuild(name: string, ownerId: bigint) {
  const existing = await prisma.guild.findFirst({ where: { name } });
  if (existing) {
    return prisma.guild.update({ where: { guildId: existing.guildId }, data: { ownerId } });
  }
  return prisma.guild.create({ data: { name, ownerId, memberCount: 0 } });
}

async function upsertRoom(guildId: bigint, name: string, topic: string) {
  const existing = await prisma.channel.findFirst({ where: { guildId, name } });
  if (existing) {
    return prisma.channel.update({ where: { channelId: existing.channelId }, data: { topic, type: 'TEXT' } });
  }
  return prisma.channel.create({ data: { guildId, name, topic, type: 'TEXT' } });
}

async function addMember(guildId: bigint, userId: bigint) {
  await prisma.member.upsert({
    where: { guildId_userId: { guildId, userId } },
    update: {},
    create: { guildId, userId },
  });
}

async function addMessage(channelId: bigint, authorId: bigint, content: string, createdAt: Date) {
  const existing = await prisma.message.findFirst({ where: { channelId, authorId, content } });
  if (existing) return existing;
  return prisma.message.create({ data: { channelId, authorId, content, createdAt } });
}

async function main() {
  const users = new Map<string, { userId: bigint }>();
  for (const [username, roleTitle, currentActivity] of userSeeds) {
    users.set(username, await upsertUser(username, roleTitle, currentActivity));
  }

  const guilds = new Map<string, { guildId: bigint }>();
  for (const guildName of ['Web Dev Guild', 'Security Lab']) {
    const owner = users.get(guildName === 'Web Dev Guild' ? 'Sara Benali' : 'Omar Tazi');
    guilds.set(guildName, await upsertGuild(guildName, owner!.userId));
  }

  const rooms = new Map<string, { channelId: bigint }>();
  for (const [guildName, ownerName, roomName, topic] of roomSeeds) {
    const guild = guilds.get(guildName)!;
    const room = await upsertRoom(guild.guildId, roomName, topic);
    rooms.set(`${guildName}:${roomName}`, room);
    const guildMembers = guildName === 'Web Dev Guild'
      ? ['Sara Benali', 'Omar Tazi', 'Lina Haddad']
      : ['Omar Tazi', 'Sara Benali', 'Youssef Amrani'];
    for (const username of guildMembers) await addMember(guild.guildId, users.get(username)!.userId);
    await addMember(guild.guildId, users.get(ownerName)!.userId);
  }

  for (const [guildName, guild] of guilds) {
    await prisma.guild.update({
      where: { guildId: guild.guildId },
      data: { memberCount: await prisma.member.count({ where: { guildId: guild.guildId } }) },
    });
  }

  const seededMessages = new Map<string, { messageId: bigint }>();
  const start = Date.now() - 3 * 60 * 60 * 1000;
  for (const [index, [guildName, roomName, username, content]] of messageSeeds.entries()) {
    const room = rooms.get(`${guildName}:${roomName}`)!;
    const message = await addMessage(room.channelId, users.get(username)!.userId, content, new Date(start + index * 12 * 60 * 1000));
    seededMessages.set(content, message);
  }

  const reactionMessage = seededMessages.get('That fixed it, thanks!');
  if (reactionMessage) {
    for (const username of ['Sara Benali', 'Omar Tazi']) {
      await prisma.reaction.upsert({
        where: {
          messageId_userId_emoji: {
            messageId: reactionMessage.messageId,
            userId: users.get(username)!.userId,
            emoji: '👍',
          },
        },
        update: {},
        create: { messageId: reactionMessage.messageId, userId: users.get(username)!.userId, emoji: '👍' },
      });
    }
  }

  console.log(`Seeded ${users.size} users, ${guilds.size} collectives, ${rooms.size} rooms, and ${messageSeeds.length} messages in the chat schema.`);
  console.log(`Test tag for Sara Benali: ${testTag(1)}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
