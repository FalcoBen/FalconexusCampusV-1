import { Injectable } from '@nestjs/common';
import { TOPICS } from './config';
import { KafkaService } from './kafka.service';
import { dispatch, Evt } from './protocol';
import { RegistryService } from './registry.service';
import { SessionLoader } from './session-loader.service';

/** Kafka -> local WebSocket fan-out. Registered in constructor so no event is missed. */
@Injectable()
export class EventsConsumer {
  constructor(
    kafka: KafkaService,
    private readonly registry: RegistryService,
    private readonly loader: SessionLoader,
  ) {
    kafka.on(TOPICS.messages, (v) => this.onMessage(v));
    kafka.on(TOPICS.presence, (v) => this.onPresence(v));
    kafka.on(TOPICS.voice, (v) => this.onVoice(v));
    kafka.on(TOPICS.membership, (v) => this.onMembership(v));
  }

  private onMessage(v: any) {
    const channelId = String(v?.channel_id ?? '');
    const messageId = String(v?.message_id ?? '');
    if (!channelId || !messageId) return;
    const eventType = v.type === 'MESSAGE_UPDATE' || v.type === 'MESSAGE_EDIT' ? Evt.MESSAGE_UPDATE : v.type === 'MESSAGE_DELETE' ? Evt.MESSAGE_DELETE : Evt.MESSAGE_CREATE;
    const out = dispatch(eventType, v.type === 'MESSAGE_DELETE' ? {
      ...v,
      channel_id: channelId,
      message_id: messageId,
      author_id: v.author_id != null ? String(v.author_id) : undefined,
    } : v.message ?? {
      ...v,
      channel_id: channelId,
      message_id: messageId,
    });
    if (eventType === Evt.MESSAGE_CREATE) this.registry.remember(channelId, messageId, out);
    this.registry.toChannel(channelId, out); // serialized once, shared
  }

  private async onMembership(v: any) {
    const userId = String(v?.user_id ?? '');
    if (!userId) return;
    const userTag = String(v?.user_tag_id ?? '');
    if (userTag) {
      const state = await this.loader.load(userTag);
      if (state) this.registry.refresh(userId, state);
    }
    this.registry.toUser(userId, dispatch(Evt.MEMBERSHIP_UPDATE, {}));
  }

  private onPresence(v: any) {
    const userId = String(v?.user_id ?? '');
    if (!userId) return;
    this.registry.toPresenceRecipients(
      userId,
      dispatch(Evt.PRESENCE_UPDATE, {
        user_id: userId,
        status: v.status,
        timestamp: v.timestamp,
      }),
    );
  }

  private onVoice(v: any) {
    const channelId = String(v?.channel_id ?? '');
    const guildId = v?.guild_id != null ? String(v.guild_id) : this.registry.guildOf(channelId);
    if (!guildId) return;
    this.registry.toGuild(
      guildId,
      dispatch(Evt.VOICE_STATE_UPDATE, {
        user_id: String(v.user_id),
        channel_id: channelId,
        guild_id: guildId,
        action: v.action,
        self_mute: !!v.self_mute,
        self_deaf: !!v.self_deaf,
      }),
    );
  }
}