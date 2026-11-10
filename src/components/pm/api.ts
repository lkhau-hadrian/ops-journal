import type { Board, Child, Comment, CreateRequest, CreateResult, Detail, FileRec, Person, PlanResult, ProjectRequest, Speaker, Task } from '@/lib/pm/types';

// MC: one tracker page per source (legal, people-ops); the page picks which one this module talks to.
let BASE = '/api/pm/legal';
let sourceId = 'legal';
export function useSource(id: string) {
  if (id === sourceId) return;
  sourceId = id; BASE = `/api/pm/${id}`; peopleCache = null; meCache = null;
}

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function fetchBoard(): Promise<Board> {
  const res = await fetch(`${BASE}/board`, { credentials: 'same-origin' });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new HttpError(res.status, body.error ?? `HTTP ${res.status}`);
  }
  return res.json();
}

export async function savePlan(key: string, start: string, end: string): Promise<PlanResult> {
  const res = await fetch(`${BASE}/tasks/${encodeURIComponent(key)}/plan`, {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ start, end }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(res.status, body.error ?? `HTTP ${res.status}`);
  return body;
}

export async function createTask(req: CreateRequest): Promise<CreateResult> {
  const res = await fetch(`${BASE}/tasks`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(res.status, body.error ?? `HTTP ${res.status}`);
  return body;
}

export async function createProject(req: ProjectRequest): Promise<CreateResult> {
  const res = await fetch(`${BASE}/epics`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(res.status, body.error ?? `HTTP ${res.status}`);
  return body;
}

export async function fetchComments(key: string): Promise<Comment[]> {
  const res = await fetch(`${BASE}/tasks/${encodeURIComponent(key)}/comments`, { credentials: 'same-origin' });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(res.status, body.error ?? `HTTP ${res.status}`);
  return body.comments ?? [];
}

/** Tell the API this viewer has read a ticket's comments, through the newest one they saw. */
export async function markRead(key: string, through?: string): Promise<void> {
  const res = await fetch(`${BASE}/tasks/${encodeURIComponent(key)}/read`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(through ? { through } : {}),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new HttpError(res.status, body.error ?? `HTTP ${res.status}`);
  }
}

export async function addComment(key: string, text: string, as?: Speaker | null): Promise<Comment> {
  const res = await fetch(`${BASE}/tasks/${encodeURIComponent(key)}/comments`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(as ? { body: text, as } : { body: text }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(res.status, body.error ?? `HTTP ${res.status}`);
  return body;
}

export interface Move { theme: string; before?: string; after?: string }

export async function moveTheme(key: string, move: Move): Promise<Task | null> {
  const res = await fetch(`${BASE}/tasks/${encodeURIComponent(key)}/theme`, {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(move),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(res.status, body.error ?? `HTTP ${res.status}`);
  return body.task ?? null;
}

export interface EpicMove { epic: string; before?: string; after?: string }

export async function moveEpic(key: string, move: EpicMove): Promise<Task | null> {
  const res = await fetch(`${BASE}/tasks/${encodeURIComponent(key)}/epic`, {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(move),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(res.status, body.error ?? `HTTP ${res.status}`);
  return body.task ?? null;
}

export interface Update { status?: 'todo' | 'inprogress' | 'done'; owner?: string; ownerDisplay?: string; start?: string; end?: string; plannedEnd?: string }

export async function updateTask(key: string, up: Update): Promise<{ task: Task | null; plan: PlanResult | null }> {
  const res = await fetch(`${BASE}/tasks/${encodeURIComponent(key)}`, {
    method: 'PATCH',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...up, ownerDisplay: undefined, plannedEnd: undefined }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(res.status, body.error ?? `HTTP ${res.status}`);
  return body;
}

let peopleCache: Promise<Person[]> | null = null;
export function fetchPeople(): Promise<Person[]> {
  peopleCache ??= fetch(`${BASE}/people`, { credentials: 'same-origin' })
    .then(async (res) => {
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new HttpError(res.status, body.error ?? `HTTP ${res.status}`);
      return body.people as Person[];
    })
    .catch((e) => { peopleCache = null; throw e; });
  return peopleCache;
}

async function body<T>(res: Response): Promise<T> {
  const b = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(res.status, b.error ?? `HTTP ${res.status}`);
  return b;
}

export const fetchDetail = (key: string) =>
  fetch(`${BASE}/tasks/${encodeURIComponent(key)}/detail`, { credentials: 'same-origin' }).then((r) => body<Detail>(r));

export const addChild = (key: string, title: string, requirement: boolean) =>
  fetch(`${BASE}/tasks/${encodeURIComponent(key)}/children`, {
    method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title, requirement }),
  }).then((r) => body<Child>(r));

export const uploadFile = (key: string, file: File) =>
  fetch(`${BASE}/tasks/${encodeURIComponent(key)}/files`, {
    method: 'POST', credentials: 'same-origin', headers: { 'X-File-Name': encodeURIComponent(file.name), 'Content-Type': 'application/octet-stream' }, body: file,
  }).then((r) => body<FileRec>(r));

export const editChild = (key: string, edit: { title?: string; requirement?: boolean; owner?: string; date?: string }) =>
  fetch(`${BASE}/children/${encodeURIComponent(key)}`, {
    method: 'PATCH', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(edit),
  }).then((r) => body<{ ok: true }>(r));

export const deleteChild = (key: string) =>
  fetch(`${BASE}/children/${encodeURIComponent(key)}`, { method: 'DELETE', credentials: 'same-origin' }).then((r) => body<{ ok: true }>(r));

let meCache: Promise<string> | null = null;
export function fetchMe(): Promise<string> {
  meCache ??= fetch(`${BASE}/me`, { credentials: 'same-origin' }).then((r) => body<{ email: string }>(r)).then((b) => b.email).catch((e) => { meCache = null; throw e; });
  return meCache;
}

export const deleteTask = (key: string) =>
  fetch(`${BASE}/tasks/${encodeURIComponent(key)}`, { method: 'DELETE', credentials: 'same-origin' }).then((r) => body<{ ok: true }>(r));

/** Set who said a comment (every one posts under the Jira token's account); a blank name clears it. */
export async function setSpeaker(key: string, commentId: string, sp: Speaker | null): Promise<Comment> {
  const res = await fetch(`${BASE}/tasks/${encodeURIComponent(key)}/comments/${encodeURIComponent(commentId)}/speaker`, {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(sp ?? { name: '', display: '' }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(res.status, body.error ?? `HTTP ${res.status}`);
  return body;
}

/** Anyone in Jira by name, for a speaker who isn't on the team list yet. */
export async function searchPeople(q: string): Promise<Person[]> {
  const res = await fetch(`${BASE}/people/search?q=${encodeURIComponent(q)}`, { credentials: 'same-origin' });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(res.status, body.error ?? `HTTP ${res.status}`);
  return body.people ?? [];
}

/** Toggle my emoji on a comment: on if I hadn't chosen it, off if I had. Returns the comment as saved. */
export async function react(key: string, commentId: string, emoji: string): Promise<Comment> {
  const res = await fetch(`${BASE}/tasks/${encodeURIComponent(key)}/comments/${encodeURIComponent(commentId)}/reactions`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ emoji }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(res.status, body.error ?? `HTTP ${res.status}`);
  return body;
}
