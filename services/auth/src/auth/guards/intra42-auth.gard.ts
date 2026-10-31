import { Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

@Injectable()
export class IntraAuthGuard extends AuthGuard('intra42') {
  handleRequest<TUser = any>(err: any, user: TUser): TUser {
    if (err) 
      console.error('Intra42 OAuth error:', err.message ?? err);
    return (user || null) as TUser;
  }
}