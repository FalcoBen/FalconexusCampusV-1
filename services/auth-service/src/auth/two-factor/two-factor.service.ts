import {
  Injectable,
  BadRequestException,
  ConflictException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { generateSecret, generateURI, verify } from 'otplib';
import { toDataURL } from 'qrcode';
import { PrismaService } from '../../prisma/prisma.service.js';
import { PasswordHasher } from '@nestjs/authentication';
import { RedisService } from '../../redis/redis.service.js';
import { profileCacheKey } from '../../redis/cache-keys.js';
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000;
const LOCKED_MESSAGE =
  'Too many failed attempts. Account is temporarily locked. Try again later.';

type CheckMode = 'setup' | 'login';

// Backup codes are stored as a plain sha256 of the normalised code.
const hashBackupCode = (code: string): string =>
  createHash('sha256').update(code.trim().toUpperCase()).digest('hex');

@Injectable()
export class TwoFactorService {
  constructor(
    private prisma: PrismaService,
    private readonly passwordHasher: PasswordHasher,
    private readonly redis: RedisService,
  ) {}

  async generateTwoFactorQRCode(
    userId: number,
    userEmail: string,
    password?: string,
  ) {
    const user = await this.prisma.user.findUnique({ where: { userId } });
    if (!user) {
      throw new UnauthorizedException('User not found.');
    }

    if (user.passwordHash) {
      if (!password) {
        throw new BadRequestException(
          'Password confirmation is required to set up 2FA.',
        );
      }
      const isPasswordValid = await this.passwordHasher.verify(
        password,
        user.passwordHash,
      );
      if (!isPasswordValid) {
        throw new UnauthorizedException(
          'Incorrect password. Please re-enter your password to enable 2FA.',
        );
      }
    }

    const existing = await this.prisma.twoFactor.findUnique({
      where: { userId },
    });
    if (existing?.isEnabled) {
      throw new ConflictException(
        '2FA is already enabled. Disable it before setting it up again.',
      );
    }

    const secret = generateSecret();

    const plaintextBackupCodes = this.generatePlaintextBackupCodes();
    const hashedBackupCodes = plaintextBackupCodes.map(hashBackupCode);

    const otpauthUrl = generateURI({
      issuer: 'NexusCampus',
      label: userEmail,
      secret,
    });

    await this.prisma.twoFactor.upsert({
      where: { userId },
      update: {
        secret,
        backupCodes: hashedBackupCodes,
        failedVerificationCount: 0,
        lockedUntil: null,
      },
      create: {
        userId,
        secret,
        backupCodes: hashedBackupCodes,
      },
    });

    const qrCodeDataUrl = await toDataURL(otpauthUrl);

    return {
      secret,
      qrCodeDataUrl,
      backupCodes: plaintextBackupCodes,
    };
  }

  async turnOnTwoFactor(userId: number, code: string) {
    await this.checkCode(userId, code, 'setup');

    await this.prisma.twoFactor.update({
      where: { userId },
      data: { isEnabled: true },
    });

    // The profile payload carries twoFactorEnabled; drop this user's stale copy
    // so the settings badge flips immediately.
    await this.redis.del(profileCacheKey(userId));

    return { message: '2FA has been successfully verified and enabled.' };
  }

  async disableTwoFactor(userId: number, code: string, password?: string) {
    const user = await this.prisma.user.findUnique({ where: { userId } });
    if (!user) {
      throw new UnauthorizedException('User not found.');
    }

    if (user.passwordHash) {
      if (!password) {
        throw new BadRequestException(
          'Password confirmation is required to disable 2FA.',
        );
      }
      const isPasswordValid = await this.passwordHasher.verify(
        password,
        user.passwordHash,
      );
      if (!isPasswordValid) {
        throw new UnauthorizedException(
          'Incorrect password. Please re-enter your password to disable 2FA.',
        );
      }
    }

    const record = await this.prisma.twoFactor.findUnique({
      where: { userId },
    });
    if (!record || !record.isEnabled) {
      throw new BadRequestException('2FA is not enabled for this account.');
    }

    // Verifies the code (TOTP or backup) and applies the same lockout policy as
    // login. Runs before any mutation so a bad code changes nothing.
    await this.checkCode(userId, code, 'login');

    await this.prisma.$transaction([
      this.prisma.twoFactor.delete({ where: { userId } }),
      // Any half-finished sign-in challenge is meaningless once 2FA is off.
      this.prisma.twoFactorChallenge.deleteMany({ where: { userId } }),
    ]);

    await this.redis.del(profileCacheKey(userId));

    return { message: '2FA has been successfully disabled.' };
  }

  async authenticateWithTwoFactor(userId: number, code: string) {
    await this.checkCode(userId, code, 'login');
    return { message: '2FA authentication successful.' };
  }

  private async checkCode(userId: number, code: string, mode: CheckMode) {
    const record = await this.prisma.twoFactor.findUnique({
      where: { userId },
    });

    if (mode === 'setup') {
      if (!record) {
        throw new BadRequestException(
          '2FA setup has not been initiated for this user.',
        );
      }
      if (record.isEnabled) {
        throw new ConflictException('2FA is already enabled.');
      }
    } else if (!record || !record.isEnabled) {
      throw new BadRequestException('2FA is not enabled for this user.');
    }

    const now = new Date();
    if (record.lockedUntil) {
      if (record.lockedUntil > now) {
        throw new UnauthorizedException(LOCKED_MESSAGE);
      }
      await this.prisma.twoFactor.update({
        where: { userId },
        data: { failedVerificationCount: 0, lockedUntil: null },
      });
    }

    if (!/^\d{6}$/.test(code)) {
      const inputHash = hashBackupCode(code);
      const backupCodeIndex = record.backupCodes.indexOf(inputHash);

      if (backupCodeIndex !== -1) {
        const updatedBackupCodes = [...record.backupCodes];
        updatedBackupCodes.splice(backupCodeIndex, 1);

        await this.prisma.twoFactor.update({
          where: { userId },
          data: {
            backupCodes: updatedBackupCodes,
            failedVerificationCount: 0,
            lockedUntil: null,
          },
        });
        return;
      } else {
        await this.registerFailure(userId);
        throw new BadRequestException('Invalid backup code.');
      }
    }

    // Anything that is not exactly 6 digits is handled by the backup-code
    // branch above, so `code` is guaranteed to be 6 digits here.
    const totpResult = await verify({ token: code, secret: record.secret });

    if (!totpResult || !totpResult.valid) {
      await this.registerFailure(userId);
      throw new BadRequestException('Invalid 2FA authentication code.');
    }

    await this.prisma.twoFactor.update({
      where: { userId },
      data: { failedVerificationCount: 0, lockedUntil: null },
    });
  }

  private async registerFailure(userId: number) {
    const { failedVerificationCount } = await this.prisma.twoFactor.update({
      where: { userId },
      data: { failedVerificationCount: { increment: 1 } },
      select: { failedVerificationCount: true },
    });

    if (failedVerificationCount >= MAX_FAILED_ATTEMPTS) {
      await this.prisma.twoFactor.update({
        where: { userId },
        data: { lockedUntil: new Date(Date.now() + LOCK_DURATION_MS) },
      });
    }
  }

  private generatePlaintextBackupCodes(count = 10): string[] {
    return Array.from({ length: count }, () => {
      // 10 bytes -> 80 bits of entropy per code (was 40 bits).
      const hex = randomBytes(10).toString('hex');
      return `${hex.slice(0, 5)}-${hex.slice(5, 10)}-${hex.slice(10, 15)}-${hex.slice(15, 20)}`;
    });
  }
}
