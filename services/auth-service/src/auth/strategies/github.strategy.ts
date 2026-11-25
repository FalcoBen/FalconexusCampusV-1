import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import githubPkg from 'passport-github2';
import type { Profile } from 'passport-github2';
import type { OAuthProfile } from '../interfaces/oauth-profile.interface.js';
import { CookieStateStore } from './oauth-state.store.js';

// passport-github2 is CommonJS; with nodenext a default import is the safest way in.
const { Strategy } = githubPkg;

@Injectable()
export class GithubStrategy extends PassportStrategy(Strategy, 'github') {
  constructor() {
    const clientID: string = process.env.GITHUB_CLIENT_ID!;
    const clientSecret: string = process.env.GITHUB_CLIENT_SECRET!;
    const callbackURL: string = process.env.GITHUB_CALLBACK_URL!;
    const scope: string[] = ['user:email'];
    const store = new CookieStateStore();

    super({
      clientID,
      clientSecret,
      callbackURL,
      scope,
      store,
    });
  }

  async validate(
    accessToken: string,
    _refreshToken: string,
    profile: Profile,
  ): Promise<OAuthProfile> {
    const login = profile.username ?? `github_${profile.id}`;

    const res = await fetch('https://api.github.com/user/emails', {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'ft_transcendence',
      },
    });

    const emails = (await res.json()) as Array<{
      email: string;
      primary: boolean;
      verified: boolean;
    }>;

    // console.log('Real emails from GitHub API:', emails);

    const primaryVerified = emails.find((e) => e.primary && e.verified);
    const anyVerified = emails.find((e) => e.verified);
    const email = (
      primaryVerified?.email ??
      anyVerified?.email ??
      `${profile.id}+${login}@users.noreply.github.com`
    ).toLowerCase();

    return {
      provider: 'github',
      providerId: String(profile.id),
      username: login,
      email,
      avatarUrl: profile.photos?.[0]?.value ?? null,
      emailVerified:
        Boolean(primaryVerified || anyVerified) ||
        email.endsWith('@users.noreply.github.com'),
    };
  }
}
