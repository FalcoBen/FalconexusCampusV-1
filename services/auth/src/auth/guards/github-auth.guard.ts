import { Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

@Injectable()
export class GithubAuthGuard extends AuthGuard('github') {
  handleRequest<TUser = any>(err: any, user: TUser): TUser {
    if (err) 
      console.error('GitHub OAuth error:', err.message ?? err);
    return (user || null) as TUser;
  }
}