import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { emojiGroups, placeholderUser } from './data/placeholders.js';
import { ApiError, chatApi, getUserTag, setUserTag, TAG_KEY } from './api/chatApi.ts';
import { GatewayClient } from './realtime/gatewayClient.ts';

import "./chat.css"

const cx = (...classes) => classes.filter(Boolean).join(' ');

const inputClass = 'w-full rounded-lg bg-lowest px-3 py-2 text-sm text-text ring-1 ring-border outline-none placeholder:text-muted focus:ring-2 focus:ring-primary-c';
const fieldInput = cx(inputClass, 'mt-1.5 text-base sm:text-sm');

const statusColors = { online: 'bg-secondary', idle: 'bg-warning', dnd: 'bg-danger' };
const statusLabels = { online: 'Online', idle: 'Idle', dnd: 'Do not disturb' };

const roomIcon = room => room?.type === 'DM' ? 'alternate_email' : room?.type === 'VOICE' ? 'headset_mic' : 'tag';
const roomLabel = room => room?.type === 'DM' ? room.name : `#${room?.name}`;
const shortTime = date => date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const dayLabel = date => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    if (date.toDateString() === new Date().toDateString()) return 'Today';
    if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
    return date.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
};
const formatSize = bytes => bytes < 1024 ? `${bytes} B` : bytes < 1024 ** 2 ? `${(bytes / 1024).toFixed(0)} KB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`;
const fileIcon = (type = '') => type.startsWith('image/') ? 'image' : type.startsWith('video/') ? 'movie' : type.startsWith('audio/') ? 'audio_file'
    : type === 'application/pdf' ? 'picture_as_pdf' : /zip|rar|tar|7z/.test(type) ? 'folder_zip' : 'description';
const isImage = file => file.type?.startsWith('image/');
const unreadDms = contacts => contacts.reduce((total, c) => total + c.unreadCount, 0);
// contact list time: "14:05" today, "Oct 30" before
const lastTime = iso => {
    if (!iso) return '';
    const date = new Date(iso);
    return date.toDateString() === new Date().toDateString() ? shortTime(date) : date.toLocaleDateString([], { month: 'short', day: 'numeric' });
};
// "**hi** `x`" -> "hi x": for one-line previews (reply quotes, delete confirmation)
const errorText = (error, fallback) => error instanceof Error ? error.message : fallback;
const plainText = text => (text || '').replace(/```\w*\n?/g, ' ').replace(/\|\|[^|]*\|\|/g, '(spoiler)').replace(/[*`~]/g, '').replace(/\s+/g, ' ').trim();
// phones and tablets: no hover, Enter makes a new line
const isTouch = () => window.matchMedia?.('(pointer: coarse)').matches;
// the room search: a message shows when its text contains the search, ignoring case
const matchesSearch = (message, search) => !search || message.message.toLowerCase().includes(search.toLowerCase());
const isEmojiOnly = text => /^[\p{Extended_Pictographic}\p{Emoji_Component}‍️\s]+$/u.test(text) && /\p{Extended_Pictographic}/u.test(text) && [...text.trim()].length <= 8;

// ===== small hooks =====

// copy text to the clipboard; `copied` is true for 1.5s after
function useCopy() {
    const [copied, setCopied] = useState(false);
    const copy = async text => {
        try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); }
        catch { /* clipboard blocked */ }
    };
    return [copied, copy];
}

// call onOutside when the user clicks anywhere outside `ref` (used to close pickers)
function useClickOutside(ref, onOutside, active) {
    const onOutsideRef = useRef(onOutside);   // the latest callback, without listening again on every render
    onOutsideRef.current = onOutside;
    useEffect(() => {
        if (!active) return undefined;
        const handle = event => { if (!ref.current?.contains(event.target)) onOutsideRef.current(); };
        document.addEventListener('pointerdown', handle);
        return () => document.removeEventListener('pointerdown', handle);
    }, [active]);
}

const MAX_FILES = 5;
const MAX_SIZE = 10 * 1024 * 1024;
// the one list of allowed files, by extension (BACKEND-CONTRACT.md §13); the file picker offers the same
const FILE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.pdf', '.txt', '.md', '.zip', '.docx', '.xlsx', '.pptx'];
const allowedFile = file => FILE_EXTENSIONS.some(extension => file.name.toLowerCase().endsWith(extension));

// files waiting in the composer: [{ id, file, url }] (url = preview for images)
const revokePreviews = items => items.forEach(item => item.url && URL.revokeObjectURL(item.url));

function useAttachments() {
    const [files, setFiles] = useState([]);
    const [notice, setNotice] = useState('');   // why picked files were left out: said in the composer (refusals are inline)
    const filesRef = useRef(files);
    filesRef.current = files;
    // leaving the page frees the previews still waiting in the composer
    useEffect(() => () => revokePreviews(filesRef.current), []);
    // previews are made here, not inside setFiles: StrictMode calls that twice and one preview would leak
    const add = list => {
        const incoming = [...list];
        const accepted = incoming.filter(file => allowedFile(file) && file.size <= MAX_SIZE);
        const refused = incoming.filter(file => !accepted.includes(file));
        setNotice([
            refused.length && `Not added (type not allowed or over 10 MB): ${refused.map(file => file.name).join(', ')}`,
            files.length + accepted.length > MAX_FILES && `Up to ${MAX_FILES} files per message`,
        ].filter(Boolean).join(' · '));
        const items = accepted.slice(0, MAX_FILES - files.length).map(file => ({
            id: `${file.name}-${file.size}-${Math.random()}`, file, url: isImage(file) ? URL.createObjectURL(file) : null,
        }));
        setFiles(current => [...current, ...items]);
    };
    // drops the given files (all by default); files added meanwhile stay
    const clear = (items = files) => { setNotice(''); revokePreviews(items); setFiles(current => current.filter(item => !items.includes(item))); };
    const remove = id => clear(files.filter(item => item.id === id));
    return { files, notice, add, remove, clear };
}

// an attachment's url needs the tag header, so it is fetched and shown as a blob url (null while loading)
function useFileUrl(url) {
    const [blobUrl, setBlobUrl] = useState(null);
    useEffect(() => {
        let active = true;
        let objectUrl = null;
        chatApi.getFile(url)
            .then(blob => { if (active) { objectUrl = URL.createObjectURL(blob); setBlobUrl(objectUrl); } })
            .catch(() => { /* a file that fails to load just shows no preview */ });
        return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
    }, [url]);
    return blobUrl;
}

// ===== small reusable pieces =====

const Icon = ({ children, size = 20 }) => <span className="material-symbols-outlined" style={{ fontSize: size }}>{children}</span>;

function StatusDot({ status, className = '' }) {
    return <i className={cx('block size-2.5 rounded-full', statusColors[status] ?? 'bg-muted', className)} />;
}

function Avatar({ user = placeholderUser, size = 40, status }) {
    const name = user.name || user.username || '?';
    const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0]).join('').toUpperCase() || '?';
    const hue = [...name].reduce((total, char) => (total * 31 + char.charCodeAt(0)) % 360, 0);
    const face = user.avatarUrl
        ? <img className="shrink-0 rounded-full object-cover" src={user.avatarUrl} alt={name} style={{ width: size, height: size }} />
        : <span className="inline-flex shrink-0 items-center justify-center rounded-full font-bold text-white select-none" title={name} style={{ width: size, height: size, fontSize: size * .38, background: `hsl(${hue} 50% 40%)` }}>{initials}</span>;
    if (!status) return face;
    return <span className="relative inline-flex shrink-0">
        {face}
        <StatusDot status={status} className={cx('absolute -right-0.5 -bottom-0.5 ring-2 ring-low', size >= 64 && 'size-4')} />
    </span>;
}

// `soon` = feature not wired yet: greyed out, not clickable, tooltip says "coming soon"
function IconButton({ icon, title, onClick, active = false, soon = false, danger = false }) {
    return <button type="button" title={soon ? `${title} (coming soon)` : title} aria-label={title} aria-disabled={soon} aria-pressed={active}
        onClick={soon ? undefined : onClick}
        className={cx('inline-grid size-8 shrink-0 place-items-center rounded-lg transition-colors',
            soon ? 'cursor-not-allowed text-muted opacity-40'
                : active ? 'bg-high text-text'
                    : danger ? 'text-muted hover:bg-danger/20 hover:text-on-danger' : 'text-muted hover:bg-high hover:text-text')}>
        <Icon>{icon}</Icon>
    </button>;
}

const buttonTones = {
    primary: 'bg-primary-c text-on-primary-c shadow-lg shadow-primary-c/25 hover:bg-primary disabled:hover:bg-primary-c',
    danger: 'bg-danger text-white shadow-lg shadow-danger/25 hover:bg-danger/85 disabled:hover:bg-danger',
    ghost: 'bg-high text-text hover:bg-highest',
};

function Button({ tone = 'primary', children, className = '', ...props }) {
    return <button className={cx('inline-flex h-9 items-center justify-center gap-1.5 rounded-lg px-3.5 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-40',
        buttonTones[tone], className)} {...props}>
        {children}
    </button>;
}

const pillTones = {
    neutral: 'bg-high text-muted',
    live: 'bg-secondary/15 text-secondary',
    bad: 'bg-danger/20 text-on-danger',
};

function Pill({ tone = 'neutral', children }) {
    return <span className={cx('inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-px font-mono text-2xs font-semibold whitespace-nowrap', pillTones[tone])}>{children}</span>;
}

function Badge({ count }) {
    if (!count) return null;
    return <span className="min-w-5 shrink-0 rounded-full bg-primary-c px-1.5 text-center font-mono text-2xs leading-5 font-bold text-on-primary-c">{count > 99 ? '99+' : count}</span>;
}

function EmptyState({ icon, children }) {
    return <div className="grid justify-items-center gap-2 px-4 py-10 text-center text-sm text-muted">
        <span className="opacity-60"><Icon size={40}>{icon}</Icon></span>
        <p>{children}</p>
    </div>;
}

function ColumnHead({ children }) {
    return <div className="flex h-14 flex-none items-center justify-between gap-2 border-b border-border px-3">{children}</div>;
}

const focusable = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// centered window over the page; click outside or Escape closes it.
// Keyboard: focus moves in on open, Tab stays inside, and goes back to what opened it on close.
// Every dialog has at least one button; the first control gets the focus (an autoFocus inside wins).
function Modal({ title, onClose, wide = false, children }) {
    const box = useRef(null);
    const opener = useRef(document.activeElement);   // read while rendering, before autoFocus moves the focus
    const controls = () => [...box.current.querySelectorAll(focusable)];
    // open: focus moves in; close: it goes back to what opened the dialog
    useEffect(() => {
        if (!box.current.contains(document.activeElement)) controls()[0]?.focus();
        return () => opener.current?.focus();
    }, []);
    useEffect(() => {
        const onKey = event => {
            if (event.key === 'Escape') return onClose();
            if (event.key !== 'Tab') return;
            // Tab past the last control goes to the first, Shift+Tab past the first goes to the last
            const list = controls();
            const [edge, next] = event.shiftKey ? [list[0], list.at(-1)] : [list.at(-1), list[0]];
            if (document.activeElement === edge || !box.current.contains(document.activeElement)) { event.preventDefault(); next.focus(); }
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [onClose]);
    return <div role="dialog" aria-modal="true" aria-label={title} onClick={onClose}
        className="fixed inset-0 z-50 grid place-items-center bg-app/70 p-3 backdrop-blur-sm">
        <div ref={box} onClick={event => event.stopPropagation()}
            className={cx('max-h-[calc(100dvh-1.5rem)] w-full overflow-y-auto rounded-xl bg-cont shadow-2xl ring-1 ring-border', wide ? 'max-w-4xl' : 'max-w-sm')}>
            {children}
        </div>
    </div>;
}

// ===== rich text: **bold** *italic* ~~strike~~ `code` ```block``` ||spoiler|| and links =====

function Spoiler({ children }) {
    const [shown, setShown] = useState(false);
    return <span role="button" tabIndex={0} title={shown ? undefined : 'Click to reveal'} onClick={() => setShown(true)} onKeyDown={event => event.key === 'Enter' && setShown(true)}
        className={cx('rounded px-0.5 transition-colors', shown ? 'bg-highest/60' : 'cursor-pointer bg-highest text-transparent select-none')}>
        {children}
    </span>;
}

function CodeBlock({ lang, code }) {
    const [copied, copy] = useCopy();
    return <div className="my-1.5 max-w-full overflow-hidden rounded-lg border border-border">
        <div className="flex items-center justify-between bg-high px-3 py-1 font-mono text-2xs text-muted">
            <span>{lang || 'code'}</span>
            <button type="button" onClick={() => copy(code)} className="inline-flex items-center gap-1 hover:text-text">
                <Icon size={14}>{copied ? 'check' : 'content_copy'}</Icon>{copied ? 'Copied' : 'Copy'}
            </button>
        </div>
        <pre className="overflow-x-auto bg-lowest p-3 font-mono text-[13px] leading-5 text-on-surface"><code>{code}</code></pre>
    </div>;
}

const inlinePattern = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*)|(~~[^~\n]+~~)|(\|\|[^|\n]+\|\|)|(https?:\/\/[^\s<]+)/g;

function InlineText({ text }) {
    const parts = [];
    let last = 0;
    for (const match of text.matchAll(inlinePattern)) {
        let token = match[0];
        const key = match.index;
        if (match.index > last) parts.push(text.slice(last, match.index));
        if (match[1]) parts.push(<code key={key} className="rounded border border-border bg-highest px-1.5 py-px font-mono text-[13px]">{token.slice(1, -1)}</code>);
        else if (match[2]) parts.push(<strong key={key} className="font-bold text-text">{token.slice(2, -2)}</strong>);
        else if (match[3]) parts.push(<em key={key}>{token.slice(1, -1)}</em>);
        else if (match[4]) parts.push(<s key={key}>{token.slice(2, -2)}</s>);
        else if (match[5]) parts.push(<Spoiler key={key}>{token.slice(2, -2)}</Spoiler>);
        else {
            token = token.replace(/[.,!?)]+$/, '');   // "see https://x.com." -> the dot is not part of the link
            parts.push(<a key={key} href={token} target="_blank" rel="noreferrer" className="text-primary underline-offset-2 hover:underline">{token}</a>);
        }
        last = match.index + token.length;
    }
    if (last < text.length) parts.push(text.slice(last));
    return parts;
}

const blockPattern = /```(\w*)\n?([\s\S]*?)```/g;

function RichText({ text }) {
    const blocks = [];
    let last = 0;
    for (const match of text.matchAll(blockPattern)) {
        if (match.index > last) blocks.push(<InlineText key={`t${last}`} text={text.slice(last, match.index)} />);
        blocks.push(<CodeBlock key={`c${match.index}`} lang={match[1]} code={match[2].replace(/\n$/, '')} />);
        last = match.index + match[0].length;
    }
    if (last < text.length) blocks.push(<InlineText key={`t${last}`} text={text.slice(last)} />);
    return blocks;
}

// ===== emoji picker (composer + reactions) =====

const RECENT_KEY = 'chat.recentEmojis';
const readRecent = () => { try { return JSON.parse(localStorage.getItem(RECENT_KEY)) ?? []; } catch { return []; } };

function EmojiPicker({ onPick, className = '' }) {
    const [recent, setRecent] = useState(readRecent);
    const groups = recent.length ? { Recent: recent, ...emojiGroups } : emojiGroups;
    const [group, setGroup] = useState(Object.keys(groups)[0]);
    const pick = emoji => {
        const next = [emoji, ...recent.filter(item => item !== emoji)].slice(0, 16);
        setRecent(next);
        try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* storage blocked */ }
        onPick(emoji);
    };
    return <div className={cx('absolute z-50 w-72 max-w-[calc(100vw-1.5rem)] rounded-xl bg-highest p-2 shadow-2xl ring-1 ring-border', className)}>
        <div className="mb-1 flex gap-0.5 border-b border-border pb-1">
            {Object.entries(groups).map(([name, list]) => (
                <button type="button" key={name} title={name} onClick={() => setGroup(name)}
                    className={cx('grid size-8 place-items-center rounded-md text-lg transition', group === name ? 'bg-high' : 'opacity-50 hover:opacity-100')}>
                    {name === 'Recent' ? <Icon size={18}>schedule</Icon> : list[0]}
                </button>
            ))}
        </div>
        <p className="px-1 pb-1 text-2xs font-semibold text-muted">{group}</p>
        <div className="grid max-h-48 grid-cols-8 gap-0.5 overflow-y-auto">
            {(groups[group] ?? []).map(emoji => (
                <button type="button" key={emoji} onClick={() => pick(emoji)} className="grid size-8 place-items-center rounded-md text-xl hover:bg-high">{emoji}</button>
            ))}
        </div>
    </div>;
}

// ===== reference layout pieces (shared with the other NexusCampus pages, not rendered here) =====

function TopBar({ user, onToggleSidebar }) {
    return <header id="topbar">
        <div className="topbar__brand"><button className="icon-btn" aria-label="Toggle sidebar" onClick={onToggleSidebar}><Icon>menu_open</Icon></button><strong>NexusCampus</strong></div>
        <div id="topbar-search"><Icon>search</Icon><input aria-label="Search" placeholder="Search roadmaps, rooms, security logs..." /></div>
        <div className="topbar__actions"><button className="copilot-button"><Icon>auto_awesome</Icon><span>Copilot</span></button><button className="icon-btn" aria-label="Notifications"><Icon>notifications</Icon></button><Avatar user={user} size={32} /><div className="topbar__user"><b>{user.username}</b><span>{user.roleTitle}</span></div></div>
    </header>;
}

function Sidebar({ collapsed }) {
    const links = ['Dashboard', 'AI Roadmap & Tracks', 'Notes & AI Studio', 'Live Study Rooms', 'Schedule Planner', 'SOC & Fail2ban', 'IP Blacklist & Access', 'About'];
    return <aside id="app-sidebar" className={collapsed ? 'is-collapsed' : ''}>
        <nav><p className="nav-heading">Navigation</p>{links.map(link => <a href="#" className={link === 'Live Study Rooms' ? 'is-current' : ''} key={link}>{link}</a>)}</nav><nav><a href="#">Settings</a><a href="#">Help &amp; Docs</a></nav>
    </aside>;
}

// ===== left: collectives rail =====

const railAction = 'grid size-12 place-items-center rounded-full bg-cont text-secondary transition-all hover:rounded-xl hover:bg-secondary hover:text-on-secondary';

function CollectiveRail({ collectives = [], activeId, meId, onSelect, onCreate, onJoin }) {
    return <ul className="flex w-18 flex-none flex-col items-center gap-2 overflow-y-auto bg-rail py-3">
        {collectives.map(c => (
            <li key={c.id} className="relative">
                <button type="button" title={c.name} onClick={() => onSelect(c.id)}
                    className={cx('grid size-12 place-items-center overflow-hidden bg-cover bg-center text-lg font-bold transition-all',
                        c.id === activeId ? 'rounded-xl bg-primary-c text-on-primary-c ring-2 ring-primary-c' : 'rounded-full bg-low text-subtle hover:rounded-xl hover:bg-secondary hover:text-on-secondary')}
                    style={c.iconUrl ? { backgroundImage: `url(${c.iconUrl})` } : undefined}>
                    {!c.iconUrl && c.name[0]}
                </button>
                {/* the owner sees at a glance that nobody else can join */}
                {c.ownerId === meId && isFull(c) && <span className="pointer-events-none absolute -bottom-1 left-1/2 -translate-x-1/2"><Pill tone="bad">Full</Pill></span>}
            </li>
        ))}
        <li className="mt-auto">
            <button type="button" title="Join with code" aria-label="Join with code" onClick={onJoin} className={railAction}>
                <Icon>key</Icon>
            </button>
        </li>
        <li>
            <button type="button" title="Create collective" aria-label="Create collective" onClick={onCreate} className={railAction}>
                <Icon>add</Icon>
            </button>
        </li>
    </ul>;
}

// ===== collective: header, menu and dialogs =====

const isFull = c => c.memberCount >= c.maxMembers;

// name, "14/20 members" and a menu; owner-only items only for the owner
function CollectiveHeader({ collective, isOwner, room, onAction }) {
    const [open, setOpen] = useState(false);
    const menuRef = useRef(null);
    useClickOutside(menuRef, () => setOpen(false), open);
    const full = isFull(collective);
    const pick = kind => { setOpen(false); onAction(kind); };
    const item = (kind, icon, label, { danger = false, disabled = false, hint } = {}) =>
        <button type="button" role="menuitem" disabled={disabled} title={hint} onClick={() => pick(kind)}
            className={cx('flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm disabled:cursor-not-allowed disabled:opacity-40',
                danger ? 'text-on-danger hover:bg-danger/20' : 'text-text hover:bg-high')}>
            <Icon size={18}>{icon}</Icon><span className="min-w-0 flex-1">{label}{hint && <span className="block text-2xs text-muted">{hint}</span>}</span>
        </button>;
    return <div ref={menuRef} className="relative flex h-12 flex-none items-center gap-2 border-b border-border px-3">
        <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-bold text-text">{collective.name}</span>
            <span className="block text-2xs text-muted">{collective.memberCount}/{collective.maxMembers} members</span>
        </span>
        <IconButton icon="more_vert" title="Collective menu" active={open} onClick={() => setOpen(v => !v)} />
        {open && <div role="menu" className="absolute top-11 right-2 z-40 w-60 rounded-lg bg-highest p-1 shadow-2xl ring-1 ring-border">
            {item('invite', 'person_add', 'Invite people', full ? { disabled: true, hint: `Collective is full (${collective.memberCount}/${collective.maxMembers})` } : {})}
            {isOwner && item('create-room', 'add_circle', 'Create room')}
            {isOwner && room && room.type !== 'DM' && item('delete-room', 'delete', `Delete #${room.name}`, { danger: true })}
            {isOwner
                ? item('delete-collective', 'delete_forever', 'Delete collective', { danger: true })
                : item('leave', 'logout', 'Leave collective', { danger: true })}
        </div>}
    </div>;
}

// a dialog with one action; a refusal from the server shows inline, under the form
function ActionDialog({ title, action, tone = 'primary', disabled = false, onSubmit, onClose, children }) {
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const submit = async event => {
        event.preventDefault();
        setBusy(true);
        setError('');
        try { await onSubmit(); onClose(); }
        catch (err) { setError(errorText(err, 'Something went wrong')); setBusy(false); }
    };
    return <Modal title={title} onClose={onClose}>
        <form className="p-5" onSubmit={submit}>
            <h3 className="text-base font-bold text-text">{title}</h3>
            {children}
            {error && <Refusal>{error}</Refusal>}
            <div className="mt-4 flex justify-end gap-2">
                <Button type="button" tone="ghost" onClick={onClose}>Cancel</Button>
                <Button type="submit" tone={tone} disabled={busy || disabled}>{action}</Button>
            </div>
        </form>
    </Modal>;
}

// a refusal shown where it happened (refusals are inline, toasts are for errors)
const Refusal = ({ children }) => <p role="alert" className="mt-3 rounded-lg bg-danger/15 px-3 py-2 text-sm text-on-danger">{children}</p>;

function Field({ label, children }) {
    return <label className="mt-3 block text-xs font-semibold text-muted">{label}{children}</label>;
}

// any member makes a code to share; a full collective gets the server's refusal inline
function InviteDialog({ collective, onClose }) {
    const [code, setCode] = useState('');
    const [error, setError] = useState('');
    const [copied, copy] = useCopy();
    useEffect(() => {
        chatApi.createInvite(collective.id).then(result => setCode(result.code))
            .catch(err => setError(errorText(err, 'The invite code could not be made')));
    }, [collective.id]);
    return <Modal title="Invite people" onClose={onClose}>
        <div className="p-5">
            <h3 className="text-base font-bold text-text">Invite people to {collective.name}</h3>
            <p className="mt-1 text-sm text-muted">Share this code. Whoever has it can join with "Join with code".</p>
            {error
                ? <Refusal>{error}</Refusal>
                : <div className="mt-3 flex items-center gap-2">
                    <code aria-label="Invite code" className="min-w-0 flex-1 truncate rounded-lg bg-lowest px-3 py-2 font-mono text-sm text-text ring-1 ring-border">{code || '…'}</code>
                    <Button disabled={!code} onClick={() => copy(code)}><Icon size={16}>{copied ? 'check' : 'content_copy'}</Icon>{copied ? 'Copied' : 'Copy'}</Button>
                </div>}
            <div className="mt-4 flex justify-end">
                <Button tone="ghost" onClick={onClose}>Close</Button>
            </div>
        </div>
    </Modal>;
}

// ===== left: rooms / contacts / profile =====

function DraftLine({ draft, fallback }) {
    return draft?.trim()
        ? <span className="block truncate text-xs text-warning"><Icon size={12}>edit</Icon> {draft}</span>
        : <span className="block truncate text-xs text-on-surface/80">{fallback}</span>;
}

function RoomCard({ room, active, unread, draft, onClick }) {
    return <button onClick={onClick}
        className={cx('relative isolate flex min-h-20 w-full items-center gap-3 overflow-hidden rounded-xl bg-low p-3 text-left transition',
            active ? 'text-text ring-1 ring-primary/40' : 'text-subtle hover:text-text hover:brightness-110')}>
        {room.image && <>
            <span className="absolute inset-0 -z-10 bg-cover bg-center" style={{ backgroundImage: `url(${room.image})` }} />
            <span className={cx('absolute inset-0 -z-10 bg-linear-to-r', active ? 'from-lowest/90 to-lowest/50' : 'from-lowest/95 to-lowest/65')} />
        </>}
        <span className={cx('grid size-10 shrink-0 place-items-center rounded-lg', active ? 'bg-primary/20 text-primary' : 'bg-lowest/60 text-muted')}>
            <Icon>{roomIcon(room)}</Icon>
        </span>
        <span className="min-w-0 flex-1">
            <span className={cx('block truncate text-[15px]', unread ? 'font-bold text-text' : 'font-semibold')}>{room.name}</span>
            <DraftLine draft={active ? '' : draft} fallback={room.topic} />
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
            <Badge count={unread} />
        </span>
    </button>;
}

function ContactRow({ contact, active, draft, onClick }) {
    return <button onClick={onClick}
        className={cx('flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors', active ? 'bg-high text-text' : 'text-subtle hover:bg-cont hover:text-text')}>
        <Avatar user={contact} size={32} status={contact.status} />
        <span className="min-w-0 flex-1">
            <span className="flex items-center justify-between gap-2">
                <span className={cx('truncate text-[13px] text-text', contact.unreadCount ? 'font-bold' : 'font-medium')}>{contact.username}</span>
                <span className="shrink-0 text-[10px] text-muted">{lastTime(contact.lastMessageAt)}</span>
            </span>
            <DraftLine draft={active ? '' : draft} fallback={contact.lastMessage} />
        </span>
        <Badge count={contact.unreadCount} />
    </button>;
}

function Tab({ active, onClick, children }) {
    return <button role="tab" aria-selected={active} onClick={onClick}
        className={cx('flex h-full flex-1 items-center justify-center gap-1.5 border-b-2 text-xs font-semibold transition-colors',
            active ? 'border-primary-c text-primary' : 'border-transparent text-muted hover:bg-cont hover:text-text')}>
        {children}
    </button>;
}

function SettingRow({ label, children }) {
    return <label className="flex cursor-not-allowed items-center justify-between gap-3 py-2 text-sm text-muted" title="Coming soon">
        <span className="flex items-center gap-2 whitespace-nowrap">{label} <Pill>soon</Pill></span>
        {children}
    </label>;
}

function ProfilePanel({ user, onStatusChange }) {
    const [settings, setSettings] = useState({ notifications: true, volume: 80, theme: 'dark' });
    const update = (key, value) => setSettings(current => ({ ...current, [key]: value }));

    return <div className="flex flex-col gap-4 p-1">
        <div className="flex flex-col items-center gap-1 rounded-xl border border-primary/15 bg-linear-to-br from-primary/10 to-lowest/10 p-4 text-center">
            <Avatar user={user} size={64} status={user.status || 'online'} />
            <p className="mt-2 font-semibold text-text">{user.username}</p>
            <select value={user.status || 'online'} onChange={event => onStatusChange?.(event.target.value)} aria-label="Status" className={cx(inputClass, 'my-2 py-1.5')}>
                {Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            <strong className="text-[13px] text-text">{user.roleTitle || 'Community member'}</strong>
            <small className="text-muted">{user.currentActivity || 'Ready to connect'}</small>
        </div>

        <div className="px-1">
            <SettingRow label="Notifications">
                <input type="checkbox" disabled checked={settings.notifications} onChange={event => update('notifications', event.target.checked)} className="accent-primary-c" />
            </SettingRow>
            <SettingRow label={`Volume ${settings.volume}`}>
                <input type="range" disabled min="0" max="100" value={settings.volume} onChange={event => update('volume', +event.target.value)} className="w-24 accent-primary-c" />
            </SettingRow>
            <SettingRow label="Theme">
                <select disabled value={settings.theme} onChange={event => update('theme', event.target.value)} className="rounded-md bg-lowest px-2 py-1 text-xs ring-1 ring-border">
                    <option value="dark">Dark</option>
                    <option value="light">Light</option>
                </select>
            </SettingRow>
        </div>
    </div>;
}

function ChannelPanel({ header, user, rooms = [], contacts = [], activeRoom, unread = {}, drafts = {}, hidden, onToggle, onSelectRoom, onSelectContact, onStatusChange }) {
    const [tab, setTab] = useState('rooms');   // 'rooms' | 'contacts'
    const [showProfile, setShowProfile] = useState(false);
    const pickTab = t => { setTab(t); setShowProfile(false); };
    const toggleProfile = () => setShowProfile(p => !p);

    return <aside hidden={hidden} className="flex h-full w-64 flex-col bg-low">
        {header}
        <div className="flex h-14 flex-none items-center border-b border-border" role="tablist">
            <Tab active={!showProfile && tab === 'rooms'} onClick={() => pickTab('rooms')}>Rooms</Tab>
            <Tab active={!showProfile && tab === 'contacts'} onClick={() => pickTab('contacts')}>Contacts <Badge count={unreadDms(contacts)} /></Tab>
            <span className="px-2"><IconButton icon="left_panel_close" title="Hide rooms and contacts" onClick={onToggle} /></span>
        </div>

        <div role="tabpanel" className="flex flex-1 flex-col gap-1.5 overflow-y-auto p-2">
            {showProfile
                ? <ProfilePanel user={user} onStatusChange={onStatusChange} />
                : tab === 'rooms'
                    ? rooms.length
                        ? rooms.map(r => <RoomCard key={r.id} room={r} active={r.id === activeRoom} unread={unread[r.id]} draft={drafts[r.id]} onClick={() => onSelectRoom?.(r.id)} />)
                        : <EmptyState icon="meeting_room">No rooms in this collective yet.</EmptyState>
                    : contacts.length
                        ? contacts.map(c => <ContactRow key={c.id} contact={c} active={c.channelId === activeRoom} draft={drafts[c.channelId]} onClick={() => onSelectContact?.(c)} />)
                        : <EmptyState icon="person_search">No contacts yet. Open someone's profile from the roster and add them as a friend.</EmptyState>}
        </div>

        <div className="flex h-14 flex-none items-center gap-2 bg-lowest px-3">
            <button className="flex min-w-0 flex-1 items-center gap-2 rounded-lg p-1 text-left hover:bg-low" onClick={toggleProfile} title="Profile and settings">
                <Avatar user={user} size={32} status={user.status || 'online'} />
                <span className="min-w-0">
                    <span className="block truncate text-[13px] font-semibold text-text">{user.username}</span>
                    <span className="block text-2xs text-muted">{statusLabels[user.status] ?? 'Online'}</span>
                </span>
            </button>
            <IconButton icon="mic" title="Mute microphone" soon />
            <IconButton icon="settings" title="Settings" active={showProfile} onClick={toggleProfile} />
        </div>
    </aside>;
}

// ===== middle: stage =====

// gateway status -> connection pill
const connection = {
    ready: { tone: 'live', label: 'Live' },
    connecting: { tone: 'neutral', label: 'Connecting' },
    reconnecting: { tone: 'neutral', label: 'Reconnecting' },
    closed: { tone: 'bad', label: 'Offline' },
};

function StageHeader({ room, partner, status, channelsOpen, membersOpen, searchOpen, onChannels, onSearch, onMembers }) {
    const live = connection[status] ?? connection.closed;
    return <header className="flex h-14 flex-none items-center gap-2 border-b border-border px-3">
        {!channelsOpen && <IconButton icon="left_panel_open" title="Show rooms and contacts" onClick={onChannels} />}
        {partner
            ? <Avatar user={partner} size={32} status={partner.status ?? 'offline'} />
            : <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/15 text-primary"><Icon>{roomIcon(room)}</Icon></span>}
        <div className="min-w-0 flex-1 leading-tight">
            <div className="flex min-w-0 items-center gap-2">
                <h1 className="truncate text-[15px] font-bold text-text">{room ? room.name : 'Select a room'}</h1>
                <Pill tone={live.tone}><i className={cx('size-1.5 rounded-full bg-current', status === 'ready' && 'animate-pulse-dot')} />{live.label}</Pill>
            </div>
            <p className="truncate text-xs text-muted">
                {partner ? `${statusLabels[partner.status] ?? 'Offline'} · ${partner.roleTitle || 'Direct message'}` : room ? room.topic : 'Pick a room to start chatting'}
            </p>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
            <IconButton icon="search" title="Search messages" active={searchOpen} onClick={onSearch} />
            {room && room.type !== 'DM' && <IconButton icon="headset_mic" title="Start huddle" soon />}
            <IconButton icon="group" title="Members" active={membersOpen} onClick={onMembers} />
            <span className="hidden sm:inline-grid"><IconButton icon="more_vert" title="More" soon /></span>
        </div>
    </header>;
}

// the file needs the tag header, so it is fetched on click (not on render) and handed over as a blob
function FileCard({ file }) {
    const download = event => {
        event.preventDefault();
        chatApi.getFile(file.url).then(blob => {
            const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: file.name });
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        }).catch(() => { /* same as a broken link: nothing to save */ });
    };
    return <a href={file.url} onClick={download} download={file.name}
        className="flex w-full max-w-sm items-center gap-3 rounded-lg bg-cont p-2.5 text-muted ring-1 ring-border transition hover:text-text hover:ring-primary-c/50">
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/15 text-primary"><Icon>{fileIcon(file.type)}</Icon></span>
        <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium text-text">{file.name}</span>
            <span className="block text-2xs">{formatSize(file.size)}</span>
        </span>
        <Icon>download</Icon>
    </a>;
}

function ImageThumb({ image, onPreview, onLoad }) {
    const url = useFileUrl(image.url);
    if (!url) return null;
    return <button type="button" onClick={() => onPreview({ ...image, url })} title={image.name}
        className="overflow-hidden rounded-lg ring-1 ring-border transition hover:ring-primary-c/60">
        <img src={url} alt={image.name} onLoad={onLoad} className="max-h-64 max-w-full object-cover sm:max-w-xs" />
    </button>;
}

function Attachments({ items = [], onPreview, onLoad }) {
    if (!items.length) return null;
    const images = items.filter(isImage);
    return <div className="mt-1.5 flex flex-col gap-1.5">
        {images.length > 0 && <div className="flex flex-wrap gap-1.5">
            {images.map(image => <ImageThumb key={image.id} image={image} onPreview={onPreview} onLoad={onLoad} />)}
        </div>}
        {items.filter(item => !isImage(item)).map(file => <FileCard key={file.id} file={file} />)}
    </div>;
}

function EditBox({ initial, onSave, onCancel }) {
    const [value, setValue] = useState(initial);
    const save = () => { if (value.trim()) onSave(value.trim()); };
    const onKeyDown = event => {
        if (event.key === 'Escape') onCancel();
        else if (event.key === 'Enter' && !event.shiftKey && !isTouch()) { event.preventDefault(); save(); }
    };
    return <div className="mt-1">
        <textarea autoFocus value={value} onChange={event => setValue(event.target.value)} onKeyDown={onKeyDown}
            onFocus={event => event.target.setSelectionRange(value.length, value.length)}
            rows={Math.min(8, value.split('\n').length + 1)} aria-label="Edit message" className={cx(inputClass, 'resize-none text-base sm:text-[15px]')} />
        <p className="mt-1 text-2xs text-muted">
            escape to <button type="button" className="text-primary hover:underline" onClick={onCancel}>cancel</button> · enter to <button type="button" className="text-primary hover:underline" onClick={save}>save</button>
        </p>
    </div>;
}

// two messages in a row from the same person, less than 5 minutes apart, share one header
const sameAuthor = (previous, message) => previous && !message.replyTo
    && (previous.senderId ?? previous.senderName) === (message.senderId ?? message.senderName)
    && new Date(message.createdAt) - new Date(previous.createdAt) < 5 * 60_000;

function Message({ message, grouped, me, editing, flash, replyLoaded, actions }) {
    const mine = message.senderId === me;
    const [picking, setPicking] = useState(false);
    const [copied, copy] = useCopy();
    const toolsRef = useRef(null);
    useClickOutside(toolsRef, () => setPicking(false), picking);
    const time = new Date(message.createdAt);
    const big = isEmojiOnly(message.message);

    return <article id={`msg-${message.id}`} tabIndex={-1}
        className={cx('group relative flex gap-3 rounded-lg px-3 py-0.5 outline-none transition-colors hover:bg-low/60 focus-within:bg-low/60',
            !grouped && 'mt-3', flash && 'bg-primary-c/15')}>
        {grouped
            ? <time title={time.toLocaleString()} className="w-9 shrink-0 pt-1 text-right text-[10px] whitespace-nowrap text-muted opacity-0 group-hover:opacity-100">{shortTime(time)}</time>
            : <Avatar user={{ username: message.senderName, avatarUrl: message.avatarUrl }} size={36} />}
        <div className="min-w-0 flex-1">
            {/* replyTo is null once the original is deleted; an original not loaded yet cannot be jumped to */}
            {message.replyTo && <button type="button" onClick={() => actions.jumpTo(message.replyTo.id)} disabled={!replyLoaded}
                title={replyLoaded ? 'Jump to the original message' : 'Original message is not loaded — scroll up to load it'}
                className="mb-0.5 flex max-w-full items-center gap-1.5 text-xs text-muted enabled:hover:text-text disabled:cursor-default">
                <Icon size={14}>reply</Icon>
                <strong className="shrink-0 font-semibold text-subtle">{message.replyTo.senderName}</strong>
                <span className="truncate">{plainText(message.replyTo.message)}</span>
            </button>}
            {!grouped && <div className="flex items-baseline gap-2">
                <strong className="text-sm font-semibold text-text">{message.senderName}</strong>
                <time title={time.toLocaleString()} className="text-2xs text-muted">{shortTime(time)}</time>
            </div>}
            {editing
                ? <EditBox initial={message.message} onSave={text => actions.saveEdit(message, text)} onCancel={actions.cancelEdit} />
                : <>
                    {message.message && <div className={cx('break-words whitespace-pre-wrap text-on-surface', big ? 'text-4xl leading-tight' : 'text-[15px] leading-6')}>
                        <RichText text={message.message} />
                        {message.editedAt && <small className="ml-1 text-2xs text-muted">(edited)</small>}
                    </div>}
                    <Attachments items={message.attachments} onPreview={actions.preview} onLoad={actions.mediaLoaded} />
                    {message.reactions?.length > 0 && <div className="mt-1 flex flex-wrap gap-1">
                        {message.reactions.map(r => {
                            // the backend sends who reacted; "mine" and the count are worked out here
                            const reacted = r.userIds.includes(me);
                            return <button type="button" key={r.emoji} onClick={() => actions.react(message, r.emoji)} title={reacted ? 'Remove your reaction' : 'React too'}
                                className={cx('inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-xs font-semibold ring-1 transition-colors',
                                    reacted ? 'bg-primary-c/20 text-primary ring-primary-c' : 'bg-cont text-muted ring-border hover:ring-muted')}>
                                <span className="text-sm">{r.emoji}</span>{r.userIds.length}
                            </button>;
                        })}
                    </div>}
                </>}
        </div>

        {/* hover toolbar (tap a message on touch screens) */}
        {!editing && <div ref={toolsRef}
            className={cx('absolute -top-4 right-3 z-10 flex items-center rounded-lg bg-cont p-0.5 shadow-lg ring-1 ring-border transition-opacity',
                picking ? 'opacity-100' : 'pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100')}>
            <IconButton icon="add_reaction" title="Add reaction" active={picking} onClick={() => setPicking(v => !v)} />
            <IconButton icon="reply" title="Reply" onClick={() => actions.reply(message)} />
            {message.message && <IconButton icon={copied ? 'check' : 'content_copy'} title={copied ? 'Copied' : 'Copy text'} onClick={() => copy(message.message)} />}
            {mine && <IconButton icon="edit" title="Edit" onClick={() => actions.startEdit(message)} />}
            {mine && <IconButton icon="delete" title="Delete" danger onClick={() => actions.askDelete(message)} />}
            {picking && <EmojiPicker className="top-full right-0 mt-1" onPick={emoji => { setPicking(false); actions.react(message, emoji); }} />}
        </div>}
    </article>;
}

function DaySeparator({ date }) {
    return <div className="mx-3 mt-5 mb-1 flex items-center gap-3 text-2xs font-semibold text-muted">
        <span className="h-px flex-1 bg-border" />{dayLabel(date)}<span className="h-px flex-1 bg-border" />
    </div>;
}

function MessageArea({ room, messages, search, me, editingId, hasMore, loadingOlder, actions }) {
    const list = useRef(null);
    const atBottom = useRef(true);
    const lastCount = useRef(0);
    const firstId = useRef(null);
    const fromBottom = useRef(null);   // distance to the bottom when an older page was asked for
    const [unseen, setUnseen] = useState(0);
    const [showJump, setShowJump] = useState(false);
    const [flashId, setFlashId] = useState(null);
    const visible = messages.filter(message => matchesSearch(message, search));
    const loadedIds = new Set(messages.map(message => message.id));

    const toBottom = smooth => list.current?.scrollTo({ top: list.current.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    const onScroll = () => {
        const el = list.current;
        atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        setShowJump(!atBottom.current);
        if (atBottom.current) setUnseen(0);
        // near the top: load the page before; the message you were reading stays put
        if (el.scrollTop < 100 && hasMore && !loadingOlder && fromBottom.current === null) {
            fromBottom.current = el.scrollHeight - el.scrollTop;
            actions.loadOlder().then(added => { if (!added) fromBottom.current = null; });
        }
    };
    const scrollToMessage = id => {
        const el = document.getElementById(`msg-${id}`);
        if (!el) return;
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setFlashId(id);
        setTimeout(() => setFlashId(null), 1600);
    };
    // the original may be hidden by the search: clear it, then jump once the full list is drawn
    const jumpTo = id => {
        const original = messages.find(message => message.id === id);
        if (!original || matchesSearch(original, search)) return scrollToMessage(id);
        actions.clearSearch();
        requestAnimationFrame(() => scrollToMessage(id));
    };

    // a room's first page goes to the bottom before the browser paints, or the top looks "reached" and loads a page
    useLayoutEffect(() => { if (lastCount.current === 0 && messages.length) toBottom(false); }, [messages.length]);
    // an older page was put on top: keep the same distance to the bottom, so nothing moves on screen
    useLayoutEffect(() => {
        if (fromBottom.current === null || !list.current) return;
        list.current.scrollTop = list.current.scrollHeight - fromBottom.current;
        fromBottom.current = null;
    }, [messages[0]?.id]);
    // new messages: follow them if you were at the bottom (or sent it yourself), otherwise count them
    useEffect(() => {
        const added = messages.length - lastCount.current;
        const olderPage = lastCount.current > 0 && messages[0]?.id !== firstId.current;
        lastCount.current = messages.length;
        firstId.current = messages[0]?.id;
        if (added <= 0 || olderPage) return;
        if (atBottom.current || messages[messages.length - 1]?.senderId === me) requestAnimationFrame(() => toBottom(true));
        else setUnseen(n => n + added);
    }, [messages.length]);

    const messageActions = { ...actions, jumpTo, mediaLoaded: () => atBottom.current && toBottom(false) };

    return <div className="relative min-h-0 flex-1">
        <div ref={list} onScroll={onScroll} className="h-full overflow-y-auto overscroll-contain px-1 pt-3 pb-4 sm:px-2" role="log" aria-live="polite">
            {room && hasMore && <p className="px-3 py-3 text-center text-2xs text-muted">{loadingOlder ? 'Loading older messages…' : 'Scroll up for older messages'}</p>}
            {room && !hasMore && <div className="mb-2 border-b border-border px-3 pt-4 pb-4">
                <div className="mb-3 grid size-16 place-items-center rounded-full bg-primary/15 text-primary"><Icon size={36}>{roomIcon(room)}</Icon></div>
                <h2 className="text-2xl font-bold break-words text-text">Welcome to {roomLabel(room)}</h2>
                <p className="mt-1 max-w-xl text-sm text-muted">{room.type === 'DM' ? `This is the start of your conversation with ${room.name}.` : room.topic || 'This is the start of the room.'}</p>
            </div>}
            {visible.length
                ? visible.map((message, index) => {
                    const previous = visible[index - 1];
                    const date = new Date(message.createdAt);
                    const newDay = !previous || new Date(previous.createdAt).toDateString() !== date.toDateString();
                    return <Fragment key={message.id}>
                        {newDay && <DaySeparator date={date} />}
                        <Message message={message} grouped={!newDay && sameAuthor(previous, message)} me={me}
                            editing={message.id === editingId} flash={message.id === flashId}
                            replyLoaded={!!message.replyTo && loadedIds.has(message.replyTo.id)} actions={messageActions} />
                    </Fragment>;
                })
                : <EmptyState icon="forum">{search ? 'No messages match your search.' : room ? 'No messages yet. Say hello.' : 'Pick a room to see its messages.'}</EmptyState>}
        </div>
        {showJump && <button type="button" onClick={() => toBottom(true)}
            className="absolute bottom-3 left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-primary-c px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap text-on-primary-c shadow-lg">
            <Icon size={18}>arrow_downward</Icon>{unseen ? `${unseen} new message${unseen > 1 ? 's' : ''}` : 'Jump to latest'}
        </button>}
    </div>;
}

function TypingLine({ name }) {
    return <div className="flex h-6 items-center gap-1.5 px-1 text-2xs text-muted" aria-live="polite">
        {name && <>
            <span className="flex gap-0.5">{[0, 150, 300].map(wait => <i key={wait} className="size-1 animate-bounce rounded-full bg-muted" style={{ animationDelay: `${wait}ms` }} />)}</span>
            <span><strong className="font-semibold text-subtle">{name}</strong> is typing…</span>
        </>}
    </div>;
}

function PendingFile({ item, onRemove }) {
    return <span className="relative">
        {item.url
            ? <img src={item.url} alt={item.file.name} className="size-16 rounded-lg object-cover ring-1 ring-border" />
            : <span className="flex h-16 w-44 items-center gap-2 rounded-lg bg-highest px-2.5 text-muted ring-1 ring-border">
                <Icon>{fileIcon(item.file.type)}</Icon>
                <span className="min-w-0">
                    <span className="block truncate text-xs text-text">{item.file.name}</span>
                    <span className="block text-2xs">{formatSize(item.file.size)}</span>
                </span>
            </span>}
        <button type="button" aria-label={`Remove ${item.file.name}`} onClick={onRemove}
            className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full bg-danger text-white shadow">
            <Icon size={14}>close</Icon>
        </button>
    </span>;
}

const MAX_TEXT = 4000;   // BACKEND-CONTRACT.md §13

function Composer({ room, text, setText, attachments, replyTo, typing, onTyping, onCancelReply, onSend, onEditLast, progress }) {
    const [emojiOpen, setEmojiOpen] = useState(false);
    const input = useRef(null);
    const textRef = useRef(null);
    const emojiRef = useRef(null);
    useClickOutside(emojiRef, () => setEmojiOpen(false), emojiOpen);
    const { files } = attachments;
    const sending = progress !== null;
    const canSend = Boolean(room && !sending && (text.trim() || files.length));

    // grow with the text, up to 12rem
    useEffect(() => {
        const el = textRef.current;
        if (!el) return;
        el.style.height = 'auto';
        el.style.height = `${Math.min(el.scrollHeight, 192)}px`;
    }, [text]);
    useEffect(() => { if (replyTo) textRef.current?.focus(); }, [replyTo]);

    const submit = event => {
        event.preventDefault();
        if (!canSend) return;
        // the files leave the composer only once the server has them: on an error they stay
        onSend(text.trim(), files.map(item => item.file), replyTo).then(sent => { if (sent) attachments.clear(files); });
        setText('');
        onCancelReply();
    };
    // put `before`/`after` around the selected text (or at the cursor)
    const wrap = (before, after = before) => {
        const el = textRef.current;
        const start = el?.selectionStart ?? text.length;
        const end = el?.selectionEnd ?? text.length;
        setText(text.slice(0, start) + before + text.slice(start, end) + after + text.slice(end));
        requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(start + before.length, end + before.length); });
    };
    const onKeyDown = event => {
        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && !isTouch()) submit(event);
        else if (event.key === 'Escape' && replyTo) onCancelReply();
        else if (event.key === 'ArrowUp' && !text) { event.preventDefault(); onEditLast(); }
        else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'b') { event.preventDefault(); wrap('**'); }
    };
    const onPaste = event => {
        if (!event.clipboardData.files.length) return;
        event.preventDefault();
        attachments.add(event.clipboardData.files);
    };

    return <footer className="relative flex-none px-2 pb-[max(.75rem,env(safe-area-inset-bottom))] sm:px-3">
        <TypingLine name={typing} />
        <form onSubmit={submit}
            className="relative rounded-xl border border-primary/15 bg-linear-to-br from-high to-cont shadow-xl transition focus-within:border-primary/45 focus-within:ring-2 focus-within:ring-primary-c/20">
            <span className="absolute inset-x-6 top-0 h-0.5 rounded-full bg-linear-to-r from-primary-c to-secondary" />
            {replyTo && <div className="flex items-center gap-2 border-b border-border px-3 py-1.5 text-xs text-muted">
                <Icon size={16}>reply</Icon>
                <span className="min-w-0 flex-1 truncate">Replying to <strong className="text-text">{replyTo.senderName}</strong> — {plainText(replyTo.message) || 'attachment'}</span>
                <IconButton icon="close" title="Cancel reply" onClick={onCancelReply} />
            </div>}
            {files.length > 0 && <div className="flex flex-wrap gap-2 px-3 pt-3">
                {files.map(item => <PendingFile key={item.id} item={item} onRemove={() => attachments.remove(item.id)} />)}
            </div>}
            {attachments.notice && <p role="alert" className="px-3 pt-2 text-xs text-on-danger">{attachments.notice}</p>}
            {sending && files.length > 0 && <div role="progressbar" aria-label="Uploading files" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}
                className="mx-3 mt-3 h-1.5 overflow-hidden rounded-full bg-highest">
                <div className="h-full rounded-full bg-primary-c transition-[width]" style={{ width: `${progress * 100}%` }} />
            </div>}
            <textarea ref={textRef} rows={1} value={text} disabled={!room} onKeyDown={onKeyDown} onPaste={onPaste} onChange={event => { setText(event.target.value); onTyping(); }} aria-label="Message" maxLength={MAX_TEXT}
                placeholder={room ? `Message ${roomLabel(room)}` : 'Pick a room to start chatting'}
                className="block max-h-48 min-h-12 w-full resize-none bg-transparent px-3.5 pt-3 pb-2 text-base leading-6 text-on-surface outline-none placeholder:text-muted disabled:cursor-not-allowed disabled:opacity-60 sm:text-[15px]" />
            <div className="flex items-center justify-between gap-2 border-t border-white/5 px-1.5 py-1.5">
                <div className="flex flex-wrap items-center gap-0.5">
                    <IconButton icon="add_circle" title="Attach files (or drop / paste them)" onClick={() => input.current?.click()} />
                    <input ref={input} type="file" hidden multiple accept={FILE_EXTENSIONS.join(',')} onChange={event => { attachments.add(event.target.files); event.target.value = ''; }} />
                    <span ref={emojiRef} className="relative">
                        <IconButton icon="sentiment_satisfied" title="Emoji" active={emojiOpen} onClick={() => setEmojiOpen(current => !current)} />
                        {emojiOpen && <EmojiPicker className="bottom-full left-0 mb-2" onPick={emoji => { wrap(emoji, ''); setEmojiOpen(false); }} />}
                    </span>
                    <IconButton icon="format_bold" title="Bold (Ctrl+B)" onClick={() => wrap('**')} />
                    <IconButton icon="code" title="Inline code" onClick={() => wrap('`')} />
                    <IconButton icon="code_blocks" title="Code block" onClick={() => wrap('```\n', '\n```')} />
                    <IconButton icon="visibility_off" title="Spoiler" onClick={() => wrap('||')} />
                </div>
                <div className="flex items-center gap-2">
                    {text.length > MAX_TEXT - 400 && <span className="font-mono text-2xs text-muted">{text.length}/{MAX_TEXT}</span>}
                    <Button disabled={!canSend} aria-label="Send"><span className="hidden sm:inline">Send</span> <Icon size={18}>send</Icon></Button>
                </div>
            </div>
        </form>
        <p className="mt-2 px-1 text-2xs text-muted pointer-coarse:hidden">
            <kbd className="rounded border border-border bg-cont px-1.5 font-mono">Enter</kbd> send · <kbd className="rounded border border-border bg-cont px-1.5 font-mono">Shift</kbd> + <kbd className="rounded border border-border bg-cont px-1.5 font-mono">Enter</kbd> new line · <kbd className="rounded border border-border bg-cont px-1.5 font-mono">↑</kbd> edit last
        </p>
    </footer>;
}

// ===== right: roster =====

function MemberCard({ member, isMe, onOpen }) {
    const offline = !statusLabels[member.status];
    return <button type="button" onClick={() => onOpen(member)} title={`Open ${member.username}'s profile`}
        className={cx('group flex w-full items-center gap-3 rounded-xl p-2.5 text-left transition hover:bg-cont', offline && 'opacity-55 hover:opacity-100')}>
        <Avatar user={member} size={40} status={member.status ?? 'offline'} />
        <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5">
                <span className="truncate text-[13px] font-semibold text-text">{member.username}</span>
                {isMe && <Pill>you</Pill>}
            </span>
            <span className="block truncate text-2xs text-primary/80">{member.roleTitle || 'Community member'}</span>
            {member.currentActivity && <span className="mt-0.5 flex items-center gap-1 text-2xs text-muted">
                <Icon size={12}>bolt</Icon><span className="truncate">{member.currentActivity}</span>
            </span>}
        </span>
        {!isMe && <span className="text-muted opacity-0 transition group-hover:opacity-100 pointer-coarse:opacity-100"><Icon size={18}>person</Icon></span>}
    </button>;
}

function Roster({ members = [], me, hidden, onClose, onOpen }) {
    const groups = [
        ['Online', members.filter(member => member.status === 'online')],
        ['Away', members.filter(member => member.status === 'idle' || member.status === 'dnd')],
        ['Offline', members.filter(member => !statusLabels[member.status])],
    ].filter(([, list]) => list.length);

    return <aside hidden={hidden} className="flex h-full w-72 flex-none flex-col bg-low">
        <ColumnHead>
            <strong className="text-sm text-text">Roster</strong>
            <span className="flex items-center gap-1">
                <Pill tone="live">{members.filter(member => member.status === 'online').length} online</Pill>
                <IconButton icon="right_panel_close" title="Hide roster" onClick={onClose} />
            </span>
        </ColumnHead>
        <div className="flex-1 overflow-y-auto p-2">
            {groups.length ? groups.map(([label, list]) => (
                <section key={label} className="mb-3">
                    <h3 className="px-2.5 pb-1 text-2xs font-semibold tracking-wider text-muted uppercase">{label} — {list.length}</h3>
                    {list.map(member => <MemberCard key={member.id} member={member} isMe={member.id === me} onOpen={onOpen} />)}
                </section>
            )) : <EmptyState icon="group">Members appear when you open a room.</EmptyState>}
        </div>
    </aside>;
}

// friends (ADR 0005): Add / Remove friend here; Message only for friends.
// onFriend(add) resolves when done; a refusal (rejected promise) is shown in the card
function ProfileModal({ person, isMe, isFriend, onMessage, onFriend, onClose }) {
    const [confirming, setConfirming] = useState(false);   // "Remove friend" asks first
    const [busy, setBusy] = useState(false);
    const [refusal, setRefusal] = useState('');
    const changeFriend = add => {
        setBusy(true);
        setRefusal('');
        onFriend(add).catch(error => setRefusal(error.message)).finally(() => { setBusy(false); setConfirming(false); });
    };
    return <Modal title={person.username} onClose={onClose}>
        <div className="h-20 bg-linear-to-r from-primary-c/60 to-secondary/40" />
        <div className="-mt-10 px-5 pb-5">
            <span className="inline-block rounded-full ring-4 ring-cont"><Avatar user={person} size={80} status={person.status ?? 'offline'} /></span>
            <h3 className="mt-2 text-lg font-bold text-text">{person.username}</h3>
            <p className="text-xs text-muted">{statusLabels[person.status] ?? 'Offline'}</p>
            <dl className="mt-4 space-y-2 rounded-lg bg-lowest p-3 text-sm">
                <div><dt className="text-2xs font-semibold tracking-wider text-muted uppercase">Role</dt><dd className="text-text">{person.roleTitle || 'Community member'}</dd></div>
                <div><dt className="text-2xs font-semibold tracking-wider text-muted uppercase">Doing now</dt><dd className="text-text">{person.currentActivity || '—'}</dd></div>
            </dl>
            {confirming
                ? <div className="mt-4 rounded-lg bg-lowest p-3">
                    <p className="text-sm text-text">Remove {person.username} from your friends? You won't be able to message each other.</p>
                    <div className="mt-3 flex justify-end gap-2">
                        <Button tone="ghost" autoFocus onClick={() => setConfirming(false)}>Cancel</Button>
                        <Button tone="danger" disabled={busy} onClick={() => changeFriend(false)}>Remove</Button>
                    </div>
                </div>
                : <div className="mt-4 flex flex-wrap gap-2">
                    <Button tone="ghost" className="flex-1" onClick={onClose}>Close</Button>
                    {!isMe && (isFriend
                        ? <Button tone="ghost" className="flex-1" onClick={() => setConfirming(true)}><Icon size={18}>person_remove</Icon>Remove friend</Button>
                        : <Button className="flex-1" disabled={busy} onClick={() => changeFriend(true)}><Icon size={18}>person_add</Icon>Add friend</Button>)}
                    {!isMe && isFriend && <Button className="flex-1" onClick={() => onMessage(person)}>
                        <Icon size={18}>chat</Icon>Message
                    </Button>}
                </div>}
            {refusal && <p className="mt-2 text-xs text-on-danger">{refusal}</p>}
        </div>
    </Modal>;
}

// ===== sign in =====

// the team's login stores the tag; this form is for development (paste a seed tag)
function AuthPanel({ error, onSubmit }) {
    const [userTagId, setUserTagId] = useState('');
    const submit = event => { event.preventDefault(); onSubmit(userTagId.trim()); };
    return <main className="grid min-h-full place-items-center bg-app p-4">
        <form onSubmit={submit} className="w-full max-w-sm rounded-xl border border-primary/15 bg-cont p-6 shadow-2xl">
            <p className="font-mono text-2xs font-semibold tracking-wider text-secondary uppercase">ChatSystem</p>
            <h1 className="mt-1 text-xl font-bold text-text">Please sign in</h1>
            <p className="mt-1 text-sm text-muted">Sign in to NexusCampus to use the chat.</p>
            <label className="mt-5 block text-xs font-semibold text-muted">
                User tag (development)
                {/* the tag is a secret: never shown (ADR 0002) */}
                <input type="password" value={userTagId} onChange={event => setUserTagId(event.target.value)} autoComplete="off" required autoFocus placeholder="Paste your user tag" className={fieldInput} />
            </label>
            {error && <p className="mt-2 text-xs text-on-danger">{error}</p>}
            <Button type="submit" className="mt-5 w-full">Connect</Button>
        </form>
    </main>;
}

// ===== page =====

// signs in with the stored tag; without one (or with an unknown one) shows the sign-in screen
export function LiveStudyRooms() {
    const [me, setMe] = useState(() => getUserTag() ? undefined : null);   // undefined = still checking the tag, null = signed out
    const [error, setError] = useState('');

    const signIn = async () => {
        try { setMe(await chatApi.getMe()); setError(''); }
        catch (cause) {
            setMe(null);
            setError(cause instanceof ApiError && cause.status === 401 ? 'This user tag is not known' : errorText(cause, 'Sign-in failed'));
        }
    };
    const signOut = message => { setUserTag(null); setMe(null); setError(message); };

    useEffect(() => {
        if (getUserTag()) signIn();
        // the tag changed in another tab (key null = storage cleared): a removed tag logs out, a new one signs in
        const onStorage = event => {
            if (event.key !== TAG_KEY && event.key !== null) return;
            if (getUserTag()) signIn(); else signOut('');
        };
        window.addEventListener('storage', onStorage);
        return () => window.removeEventListener('storage', onStorage);
    }, []);

    if (me === undefined) return <main className="grid min-h-full place-items-center bg-app p-4 text-sm text-muted">Signing in…</main>;
    if (!me) return <AuthPanel error={error} onSubmit={tag => { setUserTag(tag); signIn(); }} />;
    // key: another user remounts the chat, so nothing of the previous user's state is kept
    return <ChatPage key={me.id} me={me} onSignOut={() => signOut('This user tag is not known')} />;
}

function ChatPage({ me, onSignOut }) {
    const [collapsed, setCollapsed] = useState(false);
    const [channelsOpen, setChannelsOpen] = useState(true);
    const [membersOpen, setMembersOpen] = useState(true);
    const [layoutMode, setLayoutMode] = useState('wide');   // 'wide' | 'medium' | 'narrow'
    const shellRef = useRef(null);
    const gatewayRef = useRef(null);
    const [status, setStatus] = useState('online');   // my presence, as last sent
    const [collectives, setCollectives] = useState([]);
    const [rooms, setRooms] = useState([]);
    const [contacts, setContacts] = useState([]);
    const [members, setMembers] = useState([]);
    const [collectiveId, setCollectiveId] = useState(null);
    const [room, setRoom] = useState(null);
    const [searchOpen, setSearchOpen] = useState(false);
    const [search, setSearch] = useState('');
    const [toast, setToast] = useState('');
    const [messages, setMessages] = useState([]);
    const [connectionStatus, setConnectionStatus] = useState('connecting');
    const [unread, setUnread] = useState({});        // roomId -> count
    const [drafts, setDrafts] = useState({});        // roomId -> half-typed text
    const [typing, setTyping] = useState(null);      // { userId, name }
    const [replyTo, setReplyTo] = useState(null);
    const [editingId, setEditingId] = useState(null);
    const [deleting, setDeleting] = useState(null);
    const [preview, setPreview] = useState(null);
    const [profile, setProfile] = useState(null);
    const [dragging, setDragging] = useState(false);
    const roomRef = useRef(null);
    roomRef.current = room;
    const roomsRef = useRef([]);
    roomsRef.current = rooms;
    const notDms = useRef(new Set());   // channels found not to be a DM (rooms of other collectives)
    const contactsRef = useRef([]);
    contactsRef.current = contacts;
    const typingTimer = useRef(null);
    const typingSentAt = useRef(0);
    const chosenStatus = useRef('online');   // the status picker's choice
    const [syncCount, setSyncCount] = useState(0);   // bumped to fetch everything again
    // upload progress of the message being sent (0..1), null when nothing is sending (ADR 0004: one bar per message)
    const [uploadProgress, setUploadProgress] = useState(null);
    // a room or DM opens on its last 50; scrolling to the top loads the 50 before them (decision #23)
    const [hasMore, setHasMore] = useState(false);
    const [loadingOlder, setLoadingOlder] = useState(false);
    const olderFor = useRef(null);   // the room whose older page is in flight: one load at a time
    const narrow = layoutMode === 'narrow';
    const wide = layoutMode === 'wide';
    const partner = room?.type === 'DM' ? contacts.find(c => c.id === room.partnerId) : null;
    const friendGone = room?.type === 'DM' && !partner;   // the open DM's partner was removed as a friend (by either side)

    // toasts are for errors only; a message appearing in the list is its own confirmation
    const notify = message => { setToast(message); window.setTimeout(() => setToast(''), 3000); };
    const fail = fallback => error => notify(errorText(error, fallback));
    const attachments = useAttachments();
    // on smaller screens the side panels are drawers: close them once you picked something
    const closeDrawers = () => { if (narrow) setChannelsOpen(false); if (!wide) setMembersOpen(false); };
    const user = { ...me, status };

    // ----- lists -----

    const loadCollectives = () => chatApi.getCollectives()
        .then(list => {
            setCollectives(list);
            setCollectiveId(current => list.some(c => c.id === current) ? current : list[0]?.id ?? null);
        })
        .catch(fail('Collectives failed to load'));
    const loadContacts = () => chatApi.getContacts()
        // the open DM is being read: a count fetched before its read marker landed is not shown
        .then(list => { setContacts(list.map(c => c.channelId === roomRef.current?.id ? { ...c, unreadCount: 0 } : c)); return list; })
        .catch(fail('Contacts failed to load'));
    // MEMBERSHIP_UPDATE and reconnects: fetch the lists again; the effects below refetch on syncCount too.
    // Contacts come first, so an open DM whose friend is gone is left, not fetched again (it would be refused)
    const resync = () => { loadCollectives(); loadContacts().finally(() => setSyncCount(count => count + 1)); };

    useEffect(() => { loadCollectives(); loadContacts(); }, []);

    // the open room stays open when the list comes again; otherwise the first room opens
    useEffect(() => {
        // no collective left: no rooms (an open DM stays)
        if (!collectiveId) { setRooms([]); setRoom(current => current?.type === 'DM' ? current : null); return undefined; }
        let active = true;
        chatApi.getRooms(collectiveId)
            .then(list => {
                if (!active) return;
                const decorated = list.map((nextRoom, index) => ({
                    ...nextRoom,
                    image: `https://images.unsplash.com/photo-${['1516321318423-f06f85e504b3', '1558655146-d09347e92766', '1542751371-adc38448a05e'][index % 3]}?w=400&h=200&fit=crop`,
                }));
                setRooms(decorated);
                setRoom(current => current?.type === 'DM' ? current : decorated.find(r => r.id === current?.id) ?? decorated[0] ?? null);
            })
            .catch(fail('Collective rooms failed to load'));
        return () => { active = false; };
    }, [collectiveId, syncCount]);

    // a room loads its messages and members; a DM its messages, and is marked read
    useEffect(() => {
        if (!room || friendGone) return undefined;   // resync fetches contacts before syncCount, so friendGone is fresh here
        let active = true;
        const load = room.type === 'DM'
            ? Promise.all([chatApi.openDm(room.partnerId), chatApi.markDmRead(room.partnerId)])
            : Promise.all([chatApi.getMessages(room.id), chatApi.getMembers(room.id)]);
        load.then(([page, nextMembers]) => {
            if (!active) return;
            setMessages(page.items);
            setHasMore(page.hasMore);
            setMembers(room.type === 'DM' ? [] : nextMembers);   // a DM has no roster
        }).catch(fail('Room failed to load'));
        return () => { active = false; };
    }, [room?.id, syncCount]);

    // no dead room: a DM with someone who is no longer a friend goes back to the first room
    useEffect(() => { if (friendGone) setRoom(rooms[0] ?? null); }, [friendGone]);

    // the open collective clicked again (from a DM) has no room change to wait for: open its first room now
    const selectCollective = id => { setRoom(id === collectiveId ? rooms[0] ?? null : null); setCollectiveId(id); };
    // DMs are for friends only, and every friend is a contact (ADR 0005)
    const openConversation = person => {
        const contact = contacts.find(c => c.id === person.id);
        if (!contact) return;   // Message only shows for friends
        // the DM's real channel id is the room id: drafts, unread and live events key on it
        setRoom({ id: contact.channelId, name: contact.username, topic: 'Direct message', type: 'DM', partnerId: contact.id });
        closeDrawers();
    };

    // ----- messages -----

    const addMessage = message => {
        setMessages(current => current.some(item => item.id === message.id) ? current : [...current, message]);
    };
    const replaceMessage = message => {
        setMessages(current => current.map(item => item.id === message.id ? message : item));
    };
    const removeMessage = id => setMessages(current => current.filter(item => item.id !== id));
    // rooms and DMs send the same way: a DM's room id is its channel id
    // answers true once the server has the message, so the composer knows whether to empty itself
    const send = (message, files = [], replyTarget = null) => {
        if (!room) return Promise.resolve(false);
        const target = room;
        setUploadProgress(0);
        // 5% steps: the page redraws ~20 times per send, not on every progress event
        return chatApi.sendMessage(target.id, { content: message, replyToId: replyTarget?.id, files }, fraction => setUploadProgress(Math.floor(fraction * 20) / 20))
            .then(sent => { addMessage(sent); return true; })
            .catch(error => {
                fail('Message failed')(error);
                // nothing typed is lost: the caption goes back to its room's draft, the reply too if that room is still open
                setDrafts(current => ({ ...current, [target.id]: current[target.id] || message }));
                if (roomRef.current?.id === target.id) setReplyTo(current => current ?? replyTarget);
                return false;
            })
            .finally(() => setUploadProgress(null));
    };
    const setDraft = value => {
        if (!room) return;
        setDrafts(current => ({ ...current, [room.id]: typeof value === 'function' ? value(current[room.id] ?? '') : value }));
    };
    // tell the room you are typing, at most every 3 seconds
    const onTyping = () => {
        if (!room || Date.now() - typingSentAt.current < 3000) return;
        typingSentAt.current = Date.now();
        gatewayRef.current?.sendTyping(room.id);
    };
    const saveEdit = (message, text) => {
        setEditingId(null);
        if (text !== message.message) chatApi.editMessage(message.id, text).then(replaceMessage).catch(fail('Edit failed'));
    };
    const deleteMessage = message => {
        setDeleting(null);
        chatApi.deleteMessage(message.id)
            .then(() => removeMessage(message.id))
            .catch(fail('Delete failed'));
    };
    const react = (message, emoji) => {
        chatApi.toggleReaction(message.id, emoji)
            .then(reactions => setMessages(current => current.map(item => item.id === message.id ? { ...item, reactions } : item)))
            .catch(fail('Reaction failed'));
    };
    // add or remove a friend: a refusal (4xx) goes back to the card, any other error is a toast
    const changeFriend = (person, add) => (add ? chatApi.addFriend(person.id) : chatApi.removeFriend(person.id))
        .then(loadContacts)
        .catch(error => {
            if (error instanceof ApiError && error.status < 500) throw error;
            fail('Friends could not be updated')(error);
        });

    // the last message may be hidden by the search: clear it so the edit box shows
    const editLast = () => {
        const last = messages.findLast(message => message.senderId === me.id);
        if (!last) return;
        if (!matchesSearch(last, search)) setSearch('');
        setEditingId(last.id);
    };
    const messageActions = {
        clearSearch: () => setSearch(''),
        reply: setReplyTo,
        startEdit: message => setEditingId(message.id),
        cancelEdit: () => setEditingId(null),
        saveEdit,
        askDelete: setDeleting,
        react,
        preview: setPreview,
        // resolves true when older messages were added
        loadOlder: () => {
            if (!room || !hasMore || olderFor.current || !messages.length) return Promise.resolve(false);
            const roomId = room.id;
            olderFor.current = roomId;
            setLoadingOlder(true);
            return chatApi.getMessages(roomId, messages[0].id)
                .then(page => {
                    if (olderFor.current !== roomId) return false;   // switched room meanwhile: drop it
                    // live events only add newer messages, so the loaded list is enough to drop repeats
                    const older = page.items.filter(item => !messages.some(m => m.id === item.id));
                    setMessages(current => [...older, ...current]);
                    setHasMore(page.hasMore);
                    return older.length > 0;
                })
                .catch(error => { fail('Older messages failed to load')(error); return false; })
                .finally(() => { if (olderFor.current === roomId) { olderFor.current = null; setLoadingOlder(false); } });
        },
    };
    // a deleted message takes its files with it: its open preview closes instead of showing a freed image
    useEffect(() => {
        if (preview && !messages.some(m => m.attachments?.some(file => file.id === preview.id))) setPreview(null);
    }, [messages]);

    // switching room: drop what belonged to the previous one, and mark this one as read
    useEffect(() => {
        setReplyTo(null);
        setEditingId(null);
        setTyping(null);
        setMessages([]);
        setHasMore(false);
        setLoadingOlder(false);
        olderFor.current = null;
        typingSentAt.current = 0;
        attachments.clear();
        if (!room?.id) { setMembers([]); return; }   // a closed room shows no members
        setContacts(current => current.map(c => c.channelId === room.id ? { ...c, unreadCount: 0 } : c));
        setUnread(current => {
            if (!current[room.id]) return current;
            const next = { ...current };
            delete next[room.id];
            return next;
        });
    }, [room?.id]);

    // ----- presence (sent over the gateway only, ADR 0003) -----

    // the picked status, except that "online" shows as "idle" while the tab is hidden
    const presenceNow = () => document.hidden && chosenStatus.current === 'online' ? 'idle' : chosenStatus.current;
    const sendPresence = () => {
        const next = presenceNow();
        gatewayRef.current?.sendPresence(next);
        setStatus(next);
    };
    const pickStatus = status => { chosenStatus.current = status; sendPresence(); };

    useEffect(() => {
        document.addEventListener('visibilitychange', sendPresence);
        return () => document.removeEventListener('visibilitychange', sendPresence);
    }, []);

    // ----- live events -----

    useEffect(() => {
        const gateway = new GatewayClient();
        gatewayRef.current = gateway;
        let wasReady = false;
        const removeStatus = gateway.onStatus(status => {
            setConnectionStatus(status);
            if (status === 'unauthorized') onSignOut();
            if (status !== 'ready') return;
            // connecting makes you online: put back the status you picked
            if (presenceNow() !== 'online') sendPresence();
            // after a reconnect: fetch what was missed while offline
            if (wasReady) resync();
            wasReady = true;
        });

        const removeCreate = gateway.on('MESSAGE_CREATE', message => {
            const open = message.channelId === roomRef.current?.id;
            const mine = message.senderId === me.id;
            setTyping(current => current?.userId === message.senderId ? null : current);
            if (open) addMessage(message);
            // a DM updates its contact's last message, and its unread count when it is not open
            if (contactsRef.current.some(c => c.channelId === message.channelId)) {
                setContacts(current => current.map(c => c.channelId === message.channelId
                    ? { ...c, lastMessage: plainText(message.message) || 'Attachment', lastMessageAt: message.createdAt, unreadCount: open || mine ? c.unreadCount : c.unreadCount + 1 }
                    : c));
            } else if (!open && !mine) {
                const id = message.channelId;
                const countUnread = () => setUnread(current => ({ ...current, [id]: (current[id] ?? 0) + 1 }));
                if (roomsRef.current.some(r => r.id === id) || notDms.current.has(id)) return countUnread();
                // an unknown channel may be a new friend's DM, whose unread the backend counts: never a room badge.
                // Fetch the contacts once to find out; a room of another collective is then remembered.
                loadContacts().then(list => {
                    if (!list || list.some(c => c.channelId === id)) return;
                    notDms.current.add(id);
                    countUnread();
                });
            }
        });
        // edits and reaction changes carry the whole message
        const removeUpdate = gateway.on('MESSAGE_UPDATE', replaceMessage);
        const removeDelete = gateway.on('MESSAGE_DELETE', event => removeMessage(String(event.message_id)));
        const removeTyping = gateway.on('TYPING_START', event => {
            if (String(event.channel_id) !== roomRef.current?.id) return;
            setTyping({ userId: String(event.user_id), name: event.username });
            clearTimeout(typingTimer.current);
            typingTimer.current = setTimeout(() => setTyping(null), 4000);
        });
        const removePresence = gateway.on('PRESENCE_UPDATE', event => {
            const update = person => person.id === String(event.user_id) ? { ...person, status: event.status } : person;
            setMembers(current => current.map(update));
            setContacts(current => current.map(update));
        });
        const removeMembership = gateway.on('MEMBERSHIP_UPDATE', resync);

        gateway.connect(getUserTag() ?? '');
        return () => {
            [removeStatus, removeCreate, removeUpdate, removeDelete, removeTyping, removePresence, removeMembership].forEach(remove => remove());
            clearTimeout(typingTimer.current);
            gateway.disconnect();
            gatewayRef.current = null;
        };
    }, []);

    const totalUnread = Object.values(unread).reduce((total, count) => total + count, 0) + unreadDms(contacts);
    useEffect(() => {
        document.title = `${totalUnread ? `(${totalUnread}) ` : ''}${room ? `${roomLabel(room)} · NexusCampus` : 'NexusCampus'}`;
    }, [room, totalUnread]);

    useEffect(() => {
        const shell = shellRef.current;
        if (!shell) return undefined;

        const updateLayoutMode = entries => {
            const width = entries[0]?.contentRect.width ?? shell.clientWidth;
            setLayoutMode(width < 768 ? 'narrow' : width < 1280 ? 'medium' : 'wide');
        };
        const observer = new ResizeObserver(updateLayoutMode);
        observer.observe(shell);
        updateLayoutMode([{ contentRect: shell.getBoundingClientRect() }]);
        return () => observer.disconnect();
    }, []);

    // phone: both side panels start closed; tablet: rooms shown, roster closed; desktop: everything shown
    useEffect(() => {
        setChannelsOpen(!narrow);
        setMembersOpen(wide);
    }, [layoutMode]);

    // smaller screens: the left column and the roster slide over the stage instead of sitting beside it
    const leftDrawer = narrow && cx('absolute inset-y-0 left-0 z-30 max-w-[92%] shadow-2xl transition-transform', !channelsOpen && 'invisible -translate-x-full');
    const rightDrawer = !wide && cx('absolute inset-y-0 right-0 z-30 max-w-[86%] shadow-2xl transition-transform', !membersOpen && 'invisible translate-x-full');
    const scrim = (narrow && channelsOpen) || (!wide && membersOpen);
    const dropFiles = room && {
        onDragOver: event => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDragging(true); } },
        onDragLeave: event => { if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false); },
        onDrop: event => { event.preventDefault(); setDragging(false); attachments.add(event.dataTransfer.files); },
    };

    // ===== collectives =====

    const [dialog, setDialog] = useState(null);   // 'create-collective' | 'join' | 'invite' | 'create-room' | 'leave' | 'delete-collective' | 'delete-room'
    const [form, setForm] = useState({ name: '', topic: '', code: '' });
    const setField = key => event => setForm(current => ({ ...current, [key]: event.target.value }));
    const openDialog = kind => { setForm({ name: '', topic: '', code: '' }); setDialog(kind); };
    const closeDialog = () => setDialog(null);
    const collective = collectives.find(c => c.id === collectiveId);
    const isOwner = collective?.ownerId === me.id;
    // after a create or a join the collective opens; the list is fetched again for the member counts
    const openCollective = next => {
        setCollectives(current => current.some(c => c.id === next.id) ? current : [...current, next]);
        selectCollective(next.id);
        loadCollectives();
    };
    // leaving or deleting moves the page to another collective, never to a dead view
    const goneCollective = id => {
        selectCollective(collectives.find(c => c.id !== id)?.id ?? null);
        setCollectives(current => current.filter(c => c.id !== id));
        loadCollectives();
    };
    const collectiveActions = {
        'create-collective': () => chatApi.createCollective(form.name.trim()).then(openCollective),
        join: () => chatApi.joinInvite(form.code.trim()).then(openCollective),
        'create-room': () => chatApi.createRoom(collective.id, { name: form.name.trim(), topic: form.topic.trim() || undefined })
            .then(created => { setRoom(created); resync(); }),
        leave: () => chatApi.leaveCollective(collective.id).then(() => goneCollective(collective.id)),
        'delete-collective': () => chatApi.deleteCollective(collective.id).then(() => goneCollective(collective.id)),
        'delete-room': () => chatApi.deleteRoom(room.id).then(() => { setRoom(rooms.find(r => r.id !== room.id) ?? null); resync(); }),
    };


    return <div className={cx('react-app h-full', collapsed && 'sidebar-collapsed')}>
        <button type="button" onClick={onSignOut} className="fixed top-3 right-3 z-40 rounded-lg bg-high px-3 py-2 text-xs font-semibold text-muted shadow-lg hover:bg-highest hover:text-text">
            Switch user
        </button>
        {/* <TopBar user={user} onToggleSidebar={() => setCollapsed(v => !v)} /> */}
        {/* <Sidebar collapsed={collapsed} /> */}
        <main className="h-dvh bg-app sm:p-3 lg:px-6">
            <div ref={shellRef} className="relative flex h-full min-h-0 min-w-0 overflow-hidden bg-lowest shadow-2xl sm:rounded-xl">
                <div className={cx('flex h-full flex-none', leftDrawer)}>
                    <CollectiveRail
                        collectives={collectives}
                        activeId={collectiveId}
                        meId={me.id}
                        onSelect={selectCollective}
                        onCreate={() => openDialog('create-collective')}
                        onJoin={() => openDialog('join')}
                    />
                    <ChannelPanel
                        header={collective && <CollectiveHeader collective={collective} isOwner={isOwner} room={room} onAction={openDialog} />}
                        user={user}
                        rooms={rooms}
                        contacts={contacts}
                        activeRoom={room?.id}
                        unread={unread}
                        drafts={drafts}
                        hidden={!narrow && !channelsOpen}
                        onToggle={() => setChannelsOpen(false)}
                        onSelectRoom={id => { setRoom(rooms.find(r => r.id === id) ?? null); closeDrawers(); }}
                        onSelectContact={openConversation}
                        onStatusChange={pickStatus}
                    />
                </div>

                <section className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-bg-surface" {...dropFiles}>
                    <StageHeader
                        room={room}
                        partner={partner}
                        status={connectionStatus}
                        channelsOpen={channelsOpen}
                        membersOpen={membersOpen}
                        searchOpen={searchOpen}
                        onChannels={() => setChannelsOpen(v => !v)}
                        onSearch={() => setSearchOpen(v => !v)}
                        onMembers={() => setMembersOpen(v => !v)}
                    />
                    {searchOpen && (
                        <div className="flex flex-none items-center gap-2 border-b border-border bg-cont px-3 py-2 text-muted">
                            <Icon>search</Icon>
                            <input autoFocus value={search} onChange={e => setSearch(e.target.value)} placeholder="Search this room" className={cx(inputClass, 'h-8 py-0 text-base sm:text-sm')} />
                            <IconButton icon="close" title="Close search" onClick={() => { setSearch(''); setSearchOpen(false); }} />
                        </div>
                    )}
                    {/* keyed by room: every scroll position and counter starts fresh in a new room */}
                    <MessageArea key={room?.id} room={room} messages={messages} search={search} me={me.id} editingId={editingId} hasMore={hasMore} loadingOlder={loadingOlder} actions={messageActions} />
                    <Composer
                        room={room}
                        text={drafts[room?.id] ?? ''}
                        setText={setDraft}
                        attachments={attachments}
                        replyTo={replyTo}
                        typing={typing?.name}
                        onTyping={onTyping}
                        onCancelReply={() => setReplyTo(null)}
                        onSend={send}
                        onEditLast={editLast}
                        progress={uploadProgress}
                    />
                    {dragging && <div className="pointer-events-none absolute inset-2 z-40 grid place-items-center rounded-xl border-2 border-dashed border-primary-c bg-bg-surface/85 text-center font-semibold text-text">
                        <span><Icon size={40}>upload_file</Icon><br />Drop files to send them in {roomLabel(room)}</span>
                    </div>}
                </section>

                <div className={cx('flex h-full flex-none', rightDrawer)}>
                    <Roster members={members} me={me.id} hidden={wide && !membersOpen} onClose={() => setMembersOpen(false)} onOpen={setProfile} />
                </div>

                {scrim && <button aria-label="Close panels" className="absolute inset-0 z-20 bg-lowest/60 backdrop-blur-sm" onClick={closeDrawers} />}
            </div>
        </main>

        {profile && <ProfileModal person={profile} isMe={profile.id === me.id} isFriend={contacts.some(c => c.id === profile.id)}
            onMessage={person => { openConversation(person); setProfile(null); }} onFriend={add => changeFriend(profile, add)} onClose={() => setProfile(null)} />}

        {deleting && <Modal title="Delete message" onClose={() => setDeleting(null)}>
            <div className="p-5">
                <h3 className="text-base font-bold text-text">Delete this message?</h3>
                <p className="mt-1 text-sm text-muted">Everyone in {roomLabel(room)} will stop seeing it. This can't be undone.</p>
                <p className="mt-3 line-clamp-3 rounded-lg bg-lowest p-3 text-sm text-on-surface">{plainText(deleting.message) || 'Attachment'}</p>
                <div className="mt-4 flex justify-end gap-2">
                    <Button tone="ghost" autoFocus onClick={() => setDeleting(null)}>Cancel</Button>
                    <Button tone="danger" onClick={() => deleteMessage(deleting)}>Delete</Button>
                </div>
            </div>
        </Modal>}

        {preview && <Modal wide title={preview.name} onClose={() => setPreview(null)}>
            <img src={preview.url} alt={preview.name} className="max-h-[75dvh] w-full rounded-t-xl bg-lowest object-contain" />
            <div className="flex items-center justify-between gap-3 p-3 text-sm">
                <span className="min-w-0 truncate text-text">{preview.name} <span className="text-muted">· {formatSize(preview.size)}</span></span>
                <a href={preview.url} download={preview.name} className="inline-flex shrink-0 items-center gap-1 text-primary hover:underline"><Icon size={18}>download</Icon>Download</a>
            </div>
        </Modal>}

        {dialog === 'invite' && collective && <InviteDialog collective={collective} onClose={closeDialog} />}
        {dialog === 'create-collective' && <ActionDialog title="Create collective" action="Create" disabled={!form.name.trim()} onSubmit={collectiveActions[dialog]} onClose={closeDialog}>
            <p className="mt-1 text-sm text-muted">You will be its owner. It starts with a #general room.</p>
            <Field label="Name"><input autoFocus required maxLength={50} value={form.name} onChange={setField('name')} className={fieldInput} /></Field>
        </ActionDialog>}
        {dialog === 'join' && <ActionDialog title="Join with code" action="Join" disabled={!form.code.trim()} onSubmit={collectiveActions[dialog]} onClose={closeDialog}>
            <Field label="Invite code"><input autoFocus required value={form.code} onChange={setField('code')} autoComplete="off" className={fieldInput} /></Field>
        </ActionDialog>}
        {dialog === 'create-room' && collective && <ActionDialog title="Create room" action="Create" disabled={!form.name.trim()} onSubmit={collectiveActions[dialog]} onClose={closeDialog}>
            <Field label="Name"><input autoFocus required maxLength={32} value={form.name} onChange={setField('name')} className={fieldInput} /></Field>
            <Field label="Topic (optional)"><input maxLength={120} value={form.topic} onChange={setField('topic')} className={fieldInput} /></Field>
            <fieldset className="mt-3 flex gap-4 text-sm">
                <legend className="mb-1.5 text-xs font-semibold text-muted">Type</legend>
                <label className="flex items-center gap-1.5 text-text"><input type="radio" name="room-type" defaultChecked className="accent-primary-c" />Text</label>
                <label className="flex cursor-not-allowed items-center gap-1.5 text-muted" title="Coming soon"><input type="radio" name="room-type" disabled />Voice <Pill>coming soon</Pill></label>
            </fieldset>
        </ActionDialog>}
        {dialog === 'leave' && collective && <ActionDialog title="Leave collective" action="Leave" tone="danger" onSubmit={collectiveActions[dialog]} onClose={closeDialog}>
            <p className="mt-1 text-sm text-muted">You will stop seeing the rooms of {collective.name}. You need a new invite code to come back.</p>
        </ActionDialog>}
        {dialog === 'delete-collective' && collective && <ActionDialog title="Delete collective" action="Delete" tone="danger" onSubmit={collectiveActions[dialog]} onClose={closeDialog}>
            <p className="mt-1 text-sm text-muted">Delete {collective.name} for everyone? All its rooms and messages go. This can't be undone.</p>
        </ActionDialog>}
        {dialog === 'delete-room' && room && <ActionDialog title="Delete room" action="Delete" tone="danger" onSubmit={collectiveActions[dialog]} onClose={closeDialog}>
            <p className="mt-1 text-sm text-muted">Delete {roomLabel(room)} for everyone? All its messages go. This can't be undone.</p>
        </ActionDialog>}
        {toast && <div role="alert" className="pointer-events-none fixed bottom-6 left-1/2 z-50 flex max-w-[calc(100vw-1.5rem)] -translate-x-1/2 items-center gap-2 rounded-xl bg-highest px-4 py-3 text-xs font-semibold text-on-danger shadow-2xl ring-1 ring-danger/30">
            <Icon size={18}>error</Icon>{toast}
        </div>}
    </div>;
}
