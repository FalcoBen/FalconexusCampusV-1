export interface OAuthProfile {
    provider: 'github' | 'google' | 'intra42';
    providerId: string;
    username: string;
    email: string;
    avatarUrl: string | null;
}
