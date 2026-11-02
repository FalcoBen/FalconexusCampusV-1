const testTag = id => String(id).padStart(2, '0').repeat(32);

export const mockUsers = [
    { id: '1', username: 'Sara Benali', avatarUrl: null, roleTitle: 'Frontend mentor', currentActivity: 'Reviewing PRs', tag: testTag(1) },
    { id: '2', username: 'Omar Tazi', avatarUrl: null, roleTitle: 'Security lead', currentActivity: 'Writing CTF challenges', tag: testTag(2) },
    { id: '3', username: 'Lina Haddad', avatarUrl: null, roleTitle: 'Full-stack student', currentActivity: 'Building the chat page', tag: testTag(3) },
    { id: '4', username: 'Youssef Amrani', avatarUrl: null, roleTitle: 'Backend student', currentActivity: 'Learning NestJS', tag: testTag(4) },
    ...Array.from({ length: 20 }, (_, index) => {
        const id = index + 5;
        return { id: String(id), username: `Student ${String(id).padStart(2, '0')}`, avatarUrl: null, roleTitle: 'Student', currentActivity: null, tag: testTag(id) };
    }),
];

export const mockCollectives = [
    { id: '25', name: 'Web Dev Guild', iconUrl: null, ownerId: '1', memberIds: ['1', '2', '3'] },
    { id: '28', name: 'Security Lab', iconUrl: null, ownerId: '2', memberIds: ['2', '1', '4'] },
];

export const mockRooms = [
    { id: '26', collectiveId: '25', name: 'general', topic: 'Anything about the web track', type: 'TEXT' },
    { id: '27', collectiveId: '25', name: 'react-help', topic: 'Stuck on React? Ask here', type: 'TEXT' },
    { id: '29', collectiveId: '28', name: 'general', topic: 'Security news and questions', type: 'TEXT' },
    { id: '30', collectiveId: '28', name: 'ctf-prep', topic: 'Training for the next CTF', type: 'TEXT' },
];

export const mockMessages = [
    { id: '32', channelId: '26', senderId: '1', message: 'Welcome to the **Web Dev Guild**! Say hi 👋' },
    { id: '33', channelId: '26', senderId: '3', message: 'Who has the slides from yesterday?' },
    { id: '34', channelId: '26', senderId: '2', message: 'They are in the shared drive, folder week-3.', replyToId: '33' },
    { id: '35', channelId: '27', senderId: '3', message: 'Why does my effect run twice in dev?' },
    { id: '36', channelId: '27', senderId: '1', message: 'StrictMode mounts twice on purpose. Clean up your effect.' },
    { id: '37', channelId: '27', senderId: '3', message: 'That fixed it, thanks!', reactions: [{ emoji: '👍', userIds: ['1', '2'] }] },
    { id: '38', channelId: '29', senderId: '2', message: 'Reminder: never commit secrets, rotate them if you do.' },
    { id: '39', channelId: '29', senderId: '4', message: 'Is there a checklist for the security review?' },
    { id: '40', channelId: '30', senderId: '2', message: 'Practice box is up, first flag is easy.' },
    { id: '41', channelId: '30', senderId: '1', message: 'On it after lunch.' },
];

export const mockTestTags = Object.fromEntries(mockUsers.map(user => [user.username, user.tag]));


// cd /goinfre/jbahmida/none
// set -a
// . .env
// set +a

// CHAT_DATABASE_URL="postgresql://chat_user:${CHAT_DB_PASSWORD}@localhost:5432/${POSTGRES_DB}?schema=chat" \
// npm --prefix services/chat_system/src run db:seed