import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { ChatService } from './chat.service';
import { UserTag } from './user-tag.decorator';

@Controller('api')
export class AppController {
  constructor(private readonly chat: ChatService) {}

  @Get('me')
  me(@UserTag() tag: string) { return this.chat.getMe(tag); }
  // ---- users ----
  @Get('users')
  users(@UserTag() tag: string) {
    return this.chat.getUsers(tag);
  }

  @Get('users/:id')
  user(@Param('id') id: string, @UserTag() tag: string) {
    return this.chat.getUser(id, tag);
  }

  @Patch('users/:id')
  updateUser(@Param('id') id: string, @UserTag() tag: string, @Body() body: any) {
    return this.chat.updateUser(id, tag, body);
  }

  // ---- presence ----
  @Patch('users/me/presence')
  presence(@UserTag() tag: string, @Body() body: { status: string }) {
    return this.chat.setPresence(tag, body.status);
  }

  // ---- guilds / collectives ----
  @Get('collectives')
  collectives(@UserTag() tag: string) {
    return this.chat.getCollectives(tag);
  }

  @Post('collectives')
  createCollective(@UserTag() tag: string, @Body() body: { name: string }) {
    return this.chat.createCollective(tag, body.name);
  }

  @Delete('collectives/:id')
  deleteCollective(@Param('id') id: string, @UserTag() tag: string) { return this.chat.deleteCollective(id, tag); }

  @Post('collectives/:id/leave')
  leaveCollective(@Param('id') id: string, @UserTag() tag: string) { return this.chat.leaveCollective(id, tag); }

  @Get('collectives/:id/rooms')
  rooms(@Param('id') id: string, @UserTag() tag: string) {
    return this.chat.getCollectiveRooms(id, tag);
  }

  @Post('collectives/:id/rooms')
  createRoom(@Param('id') id: string, @UserTag() tag: string, @Body() body: any) {
    return this.chat.createCollectiveRoom(id, tag, body);
  }

  @Delete('rooms/:id')
  deleteRoom(@Param('id') id: string, @UserTag() tag: string) { return this.chat.deleteRoom(id, tag); }

  @Post('collectives/:id/invites')
  invite(@Param('id') id: string, @UserTag() tag: string) {
    return this.chat.createInvite(id, tag);
  }

  @Post('invites/:code/join')
  joinInvite(@Param('code') code: string, @UserTag() tag: string) {
    return this.chat.joinByInvite(code, tag);
  }

  // ---- channels / rooms ----
  // @Post('rooms/:id/join')
  // joinRoom(@Param('id') id: string, @UserTag() tag: string) {
  //   return this.chat.joinRoom(id, tag);
  // }

  @Get('rooms/:id/members')
  members(@Param('id') id: string, @UserTag() tag: string) {
    return this.chat.getRoomMembers(id, tag);
  }

  @Get('rooms/:id/messages')
  messages(
    @Param('id') id: string,
    @UserTag() tag: string,
    @Query('limit') limit?: string,
    @Query('before') before?: string,
  ) {
    return this.chat.getRoomMessages(id, tag, Number(limit) || 50, before);
  }

  @Get('channels/:id/messages')
  channelMessages(
    @Param('id') id: string,
    @UserTag() tag: string,
    @Query('limit') limit?: string,
    @Query('before') before?: string,
  ) {
    return this.chat.getRoomMessages(id, tag, Number(limit) || 50, before);
  }

  @Post('rooms/:id/messages')
  @UseInterceptors(FileFieldsInterceptor([{ name: 'files', maxCount: 5 }]))
  sendMessage(
    @Param('id') id: string,
    @UserTag() tag: string,
    @Body() body: { content?: string; replyToId?: string },
    @UploadedFiles() files: { files?: Express.Multer.File[] },
  ) {
    return this.chat.createRoomMessage(id, tag, body.content ?? '', body.replyToId, files?.files ?? []);
  }

  @Patch('messages/:id')
  editMessage(
    @Param('id') messageId: string,
    @UserTag() tag: string,
    @Body() body: { content: string },
  ) {
    return this.chat.editMessage(messageId, tag, body.content);
  }

  @Delete('messages/:id')
  deleteMessage(
    @Param('id') messageId: string,
    @UserTag() tag: string,
  ) {
    return this.chat.deleteMessage(messageId, tag);
  }

  @Post('messages/:id/reactions')
  reaction(@Param('id') id: string, @UserTag() tag: string, @Body() body: { emoji: string }) {
    return this.chat.toggleReaction(id, tag, body.emoji);
  }

  @Get('files/:id')
  async file(@Param('id') id: string, @UserTag() tag: string, @Res() response: Response) {
    const result = await this.chat.getFile(id, tag);
    response.setHeader('Content-Type', result.type);
    response.setHeader('Content-Disposition', `inline; filename="${result.name.replace(/"/g, '')}"`);
    return response.sendFile(result.path);
  }

  // ---- voice ----
  @Post('channels/:id/join-voice')
  joinVoice(@Param('id') id: string, @UserTag() tag: string) {
    return this.chat.joinVoice(id, tag);
  }

  @Post('channels/:id/leave-voice')
  leaveVoice(@Param('id') id: string, @UserTag() tag: string) {
    return this.chat.leaveVoice(id, tag);
  }

  // ---- DMs (caller = header, :partnerId = public numeric id) ----
  @Get('dms')
  dms(@UserTag() tag: string) {
    return this.chat.getDirectMessages(tag);
  }

  @Get('dms/:partnerId')
  dmHistory(@UserTag() tag: string, @Param('partnerId') partnerId: string) {
    return this.chat.getDirectMessageHistory(tag, partnerId);
  }

  @Patch('dms/:partnerId/read')
  readDm(@UserTag() tag: string, @Param('partnerId') partnerId: string) {
    return this.chat.markDmRead(tag, partnerId);
  }

  @Post('friends/:userId')
  addFriend(@UserTag() tag: string, @Param('userId') userId: string) { return this.chat.addFriend(tag, userId); }

  @Delete('friends/:userId')
  removeFriend(@UserTag() tag: string, @Param('userId') userId: string) { return this.chat.removeFriend(tag, userId); }

}