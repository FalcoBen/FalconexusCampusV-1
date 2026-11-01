import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthService } from './auth.service.js';

@Injectable()
export class SessionAuthGuard implements CanActivate {
  constructor(private authService: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const token = request.cookies?.session;
    if (!token) throw new UnauthorizedException('No session cookie found');

    const user = await this.authService.validateSession(token);
    if (!user) throw new UnauthorizedException('Invalid or expired session');

    request.user = user;
    return true;
  }
}