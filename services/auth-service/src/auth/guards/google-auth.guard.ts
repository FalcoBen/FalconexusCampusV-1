import { Injectable } from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";


@Injectable()
export class GoogleAuthGuard extends AuthGuard('google') {
    handleRequest<TUser = any>(err: any, user: TUser): TUser {
        if(err)
            console.log('Google OAuth error:', err.message ?? err);
        return (user || null) as TUser;
    }
}