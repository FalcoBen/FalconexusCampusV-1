import type {
    Collective,
    Contact,
    DmPage,
    Member,
    Message,
    MessagePage,
    Ok,
    Reaction,
    Room,
    User
} from './types';

export const API_URL: string = (import.meta.env.VITE_API_URL ?? 'http://localhost:3000').replace(/\/$/, '');
// the team's login writes the tag here; the chat only reads it (ADR 0002)
export const TAG_KEY = 'chatsystem.user-tag-id';

// export const getUserTag = (): string | null => { try { return localStorage.getItem(TAG_KEY); } catch { return null; } };
// export const setUserTag = (tag: string | null) => { try { tag ? localStorage.setItem(TAG_KEY, tag) : localStorage.removeItem(TAG_KEY); } catch { /* storage blocked */ } };

export const getUserTag = (): string | null => {
    try {
        return localStorage.getItem(TAG_KEY);
    } catch {
        return null;
    }
}
export const setUserTag = (tag: string | null) => {
    try {
        tag ? localStorage.setItem(TAG_KEY, tag) : localStorage.removeItem(TAG_KEY);
    } catch {

    }
}


// a non-2xx answer; `message` is the backend's plain-words reason
export class ApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
        super(message); this.name = 'ApiError';
        this.status = status;
    }
}

// the backend's error body is { message } (a string, or a list of strings for validation errors)
const apiError = (status: number, data: unknown) => {
    const message = (data as { message?: string | string[] } | null)?.message;
    return new ApiError(status, Array.isArray(message) ? message.join(', ') : message ?? `Request failed (${status})`);
};

// sends the tag on every call; JSON bodies get their Content-Type, FormData lets the browser set the multipart one
async function send(path: string, options: RequestInit = {}): Promise<Response> {
    const userTagId = getUserTag();
    const response = await fetch(`${API_URL}${path}`, {
        ...options,
        headers: {
            ...(typeof options.body === 'string' ? { 'Content-Type': 'application/json' } : {}),
            ...(userTagId ? { 'x-user-tag': userTagId } : {}),
            ...options.headers,
        },
    });
    if (!response.ok) throw apiError(response.status, await response.json().catch(() => null));
    return response;
}

const request = <T>(path: string, options?: RequestInit): Promise<T> => send(path, options).then(response => response.json() as Promise<T>);
const withJson = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

export const chatApi = {
    getMe: () => request<User>('/api/me'),

    getCollectives: () => request<Collective[]>('/api/collectives'),
    createCollective: (name: string) => request<Collective>('/api/collectives', withJson('POST', { name })),
    deleteCollective: (id: string) => request<Ok>(`/api/collectives/${id}`, { method: 'DELETE' }),
    leaveCollective: (id: string) => request<Ok>(`/api/collectives/${id}/leave`, { method: 'POST' }),

    getRooms: (collectiveId: string) => request<Room[]>(`/api/collectives/${collectiveId}/rooms`),
    createRoom: (collectiveId: string, room: { name: string; topic?: string }) =>
        request<Room>(`/api/collectives/${collectiveId}/rooms`, withJson('POST', room)),
    deleteRoom: (roomId: string) => request<Ok>(`/api/rooms/${roomId}`, { method: 'DELETE' }),

    createInvite: (collectiveId: string) => request<{ code: string }>(`/api/collectives/${collectiveId}/invites`, { method: 'POST' }),
    joinInvite: (code: string) => request<Collective>(`/api/invites/${encodeURIComponent(code)}/join`, { method: 'POST' }),

    getMembers: (roomId: string) => request<Member[]>(`/api/rooms/${roomId}/members`),

    // rooms and DMs share these routes: `channelId` is a room id or a DM's channel id
    getMessages: (channelId: string, before?: string, limit = 50) =>
        request<MessagePage>(`/api/rooms/${channelId}/messages?limit=${limit}${before ? `&before=${encodeURIComponent(before)}` : ''}`),

    // text and files travel in one multipart request (ADR 0004); XMLHttpRequest because fetch reports no upload progress
    sendMessage: (channelId: string, draft: { content: string; replyToId?: string; files?: File[] }, onProgress?: (fraction: number) => void) => {
        const form = new FormData();
        form.append('content', draft.content);
        if (draft.replyToId) form.append('replyToId', draft.replyToId);
        draft.files?.forEach(file => form.append('files', file));
        return new Promise<Message>((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open('POST', `${API_URL}/api/rooms/${channelId}/messages`);
            const userTagId = getUserTag();
            if (userTagId) xhr.setRequestHeader('x-user-tag', userTagId);
            xhr.upload.onprogress = event => { if (event.lengthComputable) onProgress?.(event.loaded / event.total); };
            xhr.onload = () => {
                const data = (() => { try { return JSON.parse(xhr.responseText); } catch { return null; } })();
                if (xhr.status >= 200 && xhr.status < 300) resolve(data as Message);
                else reject(apiError(xhr.status, data));
            };
            xhr.onerror = () => reject(new TypeError('Failed to fetch'));
            xhr.send(form);
        });
    },
    editMessage: (id: string, content: string) => request<Message>(`/api/messages/${id}`, withJson('PATCH', { content })),
    deleteMessage: (id: string) => request<Ok>(`/api/messages/${id}`, { method: 'DELETE' }),
    toggleReaction: (id: string, emoji: string) => request<Reaction[]>(`/api/messages/${id}/reactions`, withJson('POST', { emoji })),

    // an <img src> cannot send the tag header, so files are fetched and shown as blobs
    getFile: (url: string) => send(url).then(response => response.blob()),

    getContacts: () => request<Contact[]>('/api/dms'),
    openDm: (partnerId: string) => request<DmPage>(`/api/dms/${partnerId}`),
    markDmRead: (partnerId: string) => request<Ok>(`/api/dms/${partnerId}/read`, { method: 'PATCH' }),

    addFriend: (userId: string) => request<Ok>(`/api/friends/${userId}`, { method: 'POST' }),
    removeFriend: (userId: string) => request<Ok>(`/api/friends/${userId}`, { method: 'DELETE' }),
};
