import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../redis/redis.service.js';
import { UpdateSettingDto } from './dto/update-setting.dto.js';

const USERNAME_PATTERN = /^[A-Za-z0-9_-]{3,32}$/;

@Injectable()
export class SettingsService {
  private readonly logger = new Logger(SettingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  private get userSeederUrl(): string {
    return process.env.USER_SEEDER_URL || 'http://localhost:6969';
  }

  private get userSeederKey(): string {
    return (
      process.env.USER_SEEDER_KEY ||
      process.env.SEEDER_SHARED_SECRET ||
      process.env.SEEDER_KEY ||
      'change_me_seeder_secret'
    );
  }

  async requireUser(userTag: string) {
    const cleanTag = (userTag || '').trim();

    if (!cleanTag) {
      throw new NotFoundException('User not found');
    }

    let user = await this.prisma.user.findUnique({
      where: { userTagId: cleanTag },
    });

    const seederUser = await this.fetchFromUserSeeder(cleanTag);

    if (!user) {
      if (seederUser?.username) {
        user = await this.prisma.user.upsert({
          where: { userTagId: cleanTag },
          update: {
            username: seederUser.username,
            email: seederUser.email || null,
            avatarUrl: seederUser.avatarUrl || null,
          },
          create: {
            userTagId: cleanTag,
            username: seederUser.username,
            email: seederUser.email || null,
            avatarUrl: seederUser.avatarUrl || null,
          },
        });
      }
    } else if (seederUser?.username && (user.username === user.userTagId || !user.email)) {
      user = await this.prisma.user.update({
        where: { id: user.id },
        data: {
          username: seederUser.username,
          email: seederUser.email || user.email,
          avatarUrl: seederUser.avatarUrl || user.avatarUrl,
        },
      });
    }

    if (!user) {
      throw new NotFoundException(`User "${cleanTag}" not found`);
    }

    return user;
  }

  async getSettings(userTag: string) {
    const cleanTag = (userTag || '').trim();
    if (!cleanTag) {
      throw new NotFoundException('User not found');
    }
    const cacheKey = `settings:${cleanTag}`;

    try {
      const cached = await this.redis.get(cacheKey);
      if (cached) {
        try {
          return JSON.parse(cached);
        } catch {
          await this.redis.del(cacheKey).catch(() => {});
        }
      }
    } catch (err) {
      this.logger.warn(`Redis GET failed for key "${cacheKey}": ${(err as Error).message}`);
    }

    const user = await this.requireUser(userTag);

    const userSettings = await this.prisma.settings.findUnique({
      where: { userId: user.id },
    });

    const result = {
      profile: {
        username: user.username,
        email: user.email || '',
        status: userSettings?.status || 'online',
        avatarUrl: user.avatarUrl || '',
      },
      settings: {
        theme: userSettings?.theme || 'dark',
        language: userSettings?.language || 'en',
        twoFactorAuth: userSettings?.twoFactorAuth ?? false,
        appNotifications: userSettings?.appNotifications ?? true,
      },
    };

    try {
      await this.redis.set(cacheKey, JSON.stringify(result), 60);
    } catch (err) {
      this.logger.warn(`Redis SET failed for key "${cacheKey}": ${(err as Error).message}`);
    }

    return result;
  }

  async updateSettings(userTag: string, body: UpdateSettingDto) {
    const user = await this.requireUser(userTag);

    if (body.username !== undefined || body.avatarUrl !== undefined) {
      if (body.username !== undefined) {
        if (!USERNAME_PATTERN.test(body.username)) {
          throw new BadRequestException(
            'Username must be 3-32 characters: letters, numbers, _ or -',
          );
        }
        if (body.username !== user.username) {
          const existingWithUsername = await this.prisma.user.findFirst({
            where: {
              username: body.username,
              id: { not: user.id },
            },
          });
          if (existingWithUsername) {
            throw new ConflictException(`Username "${body.username}" is already taken`);
          }
        }
      }

      try {
        await this.prisma.user.update({
          where: { id: user.id },
          data: {
            ...(body.username ? { username: body.username } : {}),
            ...(body.avatarUrl !== undefined ? { avatarUrl: body.avatarUrl || null } : {}),
          },
        });
      } catch (err: any) {
        if (err?.code === 'P2002') {
          throw new ConflictException(`Username "${body.username}" is already taken`);
        }
        throw err;
      }

      const seederFields: Record<string, string | null> = {};
      if (body.username) seederFields.username = body.username;
      if (body.avatarUrl !== undefined) seederFields.avatar_url = body.avatarUrl || null;

      if (Object.keys(seederFields).length > 0) {
        await this.patchUserSeeder(user.userTagId, seederFields);
      }
    }

    const savedSettings = await this.prisma.settings.upsert({
      where: { userId: user.id },
      update: {
        ...(body.status !== undefined ? { status: body.status } : {}),
        ...(body.theme !== undefined ? { theme: body.theme } : {}),
        ...(body.language !== undefined ? { language: body.language } : {}),
        ...(body.twoFactorAuth !== undefined ? { twoFactorAuth: body.twoFactorAuth } : {}),
        ...(body.appNotifications !== undefined ? { appNotifications: body.appNotifications } : {}),
      },
      create: {
        userId: user.id,
        status: body.status || 'online',
        theme: body.theme || 'dark',
        language: body.language || 'en',
        twoFactorAuth: body.twoFactorAuth || false,
        appNotifications: body.appNotifications ?? true,
      },
    });

    const freshUser = (await this.prisma.user.findUnique({ where: { id: user.id } })) || user;

    const cleanTag = user.userTagId;
    await Promise.allSettled([
      this.redis.del(`settings:${cleanTag}`),
      this.redis.del(`dashboard:${cleanTag}`),
    ]);

    return {
      success: true,
      message: 'Settings saved successfully',
      data: {
        profile: {
          username: freshUser.username,
          email: freshUser.email || '',
          status: savedSettings.status,
          avatarUrl: freshUser.avatarUrl || '',
        },
        settings: {
          theme: savedSettings.theme,
          language: savedSettings.language,
          twoFactorAuth: savedSettings.twoFactorAuth,
          appNotifications: savedSettings.appNotifications,
        },
      },
    };
  }

  private async fetchFromUserSeeder(userTag: string): Promise<{ username?: string; email?: string; avatarUrl?: string } | null> {
    try {
      const cleanTag = userTag.trim();
      const res = await fetch(
        `${this.userSeederUrl}/user?userTagId=${encodeURIComponent(cleanTag)}&fields=avatar_url,username,email`,
        {
          headers: {
            'X-Seeder-Key': this.userSeederKey,
            'X-Seeder-Caller': 'settings',
          },
          signal: AbortSignal.timeout(1500),
        },
      );
      if (res.ok) {
        const json = await res.json();
        if (json.data && typeof json.data === 'object') {
          let foundUsername = '';
          let foundEmail = '';
          let foundAvatar = '';
          for (const tbl of Object.values(json.data) as any[]) {
            if (tbl && typeof tbl === 'object') {
              if (tbl.username && !foundUsername) foundUsername = tbl.username;
              if (tbl.email && !foundEmail) foundEmail = tbl.email;
              const av = tbl.avatarUrl || tbl.avatar_url;
              if (av && !foundAvatar) foundAvatar = av;
            }
          }
          return {
            username: foundUsername || undefined,
            email: foundEmail || undefined,
            avatarUrl: foundAvatar || undefined,
          };
        }
        if (json.user) {
          return {
            username: json.user.username,
            email: json.user.email,
            avatarUrl: json.user.avatarUrl || json.user.avatar_url,
          };
        }
      }
    } catch {
    }
    return null;
  }

  private async patchUserSeeder(userTagId: string, fields: Record<string, string | null>) {
    try {
      const cleanTag = userTagId.trim();
      const res = await fetch(`${this.userSeederUrl}/user`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'X-Seeder-Key': this.userSeederKey,
          'X-Seeder-Caller': 'settings',
        },
        body: JSON.stringify({
          userTagId: cleanTag,
          fields,
        }),
        signal: AbortSignal.timeout(3000),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        this.logger.warn(`UserSeeder PATCH /user returned ${res.status}: ${errText}`);
      } else {
        this.logger.log(`UserSeeder PATCH /user succeeded for userTagId=${cleanTag}`);
      }
    } catch (err) {
      this.logger.warn(`Failed to sync to UserSeeder: ${(err as Error).message}`);
    }
  }
}
