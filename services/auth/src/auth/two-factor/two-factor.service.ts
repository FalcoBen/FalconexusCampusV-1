import {
  Injectable,
  BadRequestException,
  ConflictException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { generateSecret, generateURI, verify } from 'otplib';
import { toDataURL } from 'qrcode';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service.js';
import { encryptSecret, decryptSecret, hashBackupCode } from './encryption.util.js';
import { PasswordHasher } from '@nestjs/authentication';
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000;
const LOCKED_MESSAGE = 'Too many failed attempts. Account is temporarily locked. Try again later.';

type CheckMode = 'setup' | 'login';

@Injectable()
export class TwoFactorService {
  private encryptionKey: string;

  constructor(
    private prisma: PrismaService,
    private config: ConfigService,
    private readonly passwordHasher: PasswordHasher,
  ) {
    this.encryptionKey = this.config.getOrThrow<string>('ENCRYPTION_KEY_2FA_BACKUP');
  }

  async generateTwoFactorQRCode(userId: number, userEmail: string, password?: string) {
    const user = await this.prisma.user.findUnique({ where: { userId } });
    if (!user) {
      throw new UnauthorizedException('User not found.');
    }

    
    if (user.passwordHash) {
      if (!password) {
        throw new BadRequestException('Password confirmation is required to set up 2FA.');
      }
      const isPasswordValid = await this.passwordHasher.verify(password, user.passwordHash); // <-- Use this.passwordHasher
      if (!isPasswordValid) {
        throw new UnauthorizedException('Incorrect password. Please re-enter your password to enable 2FA.');
      }
    }

    const existing = await this.prisma.twoFactor.findUnique({ where: { userId } });
    if (existing?.isEnabled) {
      throw new ConflictException('2FA is already enabled. Disable it before setting it up again.');
    }

    const secret = generateSecret();
    const encryptedSecret = encryptSecret(secret, this.encryptionKey);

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
        secret: encryptedSecret,
        backupCodes: hashedBackupCodes,
        failedVerificationCount: 0,
        lockedUntil: null
      },
      create: {
        userId,
        secret: encryptedSecret,
        backupCodes: hashedBackupCodes,
      },
    });

    const qrCodeDataUrl = await toDataURL(otpauthUrl);

    return {
      secret,
      qrCodeDataUrl,
      backupCodes: plaintextBackupCodes
    };
  }

  async turnOnTwoFactor(userId: number, code: string) {
    await this.checkCode(userId, code, 'setup');

    await this.prisma.twoFactor.update({
      where: { userId },
      data: { isEnabled: true },
    });

    return { message: '2FA has been successfully verified and enabled.' };
  }

  async authenticateWithTwoFactor(userId: number, code: string) {
    await this.checkCode(userId, code, 'login');
    return { message: '2FA authentication successful.' };
  }

  private async checkCode(userId: number, code: string, mode: CheckMode) {
    const record = await this.prisma.twoFactor.findUnique({ where: { userId } });

    if (mode === 'setup') {
      if (!record) {
        throw new BadRequestException('2FA setup has not been initiated for this user.');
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

    if (code.includes('-') || code.length > 6) {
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

    if (code.length !== 6) {
      await this.registerFailure(userId);
      throw new BadRequestException('The 2FA code must be exactly 6 digits.');
    }

    const decryptedSecret = decryptSecret(record.secret, this.encryptionKey);

    const totpResult = await verify({ token: code, secret: decryptedSecret });

    if (!totpResult || !totpResult.valid) {
      await this.registerFailure(userId);
      throw new BadRequestException('Invalid 2FA authentication code.');
    }

    await this.prisma.twoFactor.update({
      where: { userId },
      data: { failedVerificationCount: 0, lockedUntil: null },
    });
  }

  private async resetFailures(userId: number) {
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

  private generatePlaintextBackupCodes(count = 5): string[] {
    return Array.from({ length: count }, () => {
      const hex = randomBytes(5).toString('hex');
      return `${hex.slice(0, 5)}-${hex.slice(5)}`;
    });
  }
}
