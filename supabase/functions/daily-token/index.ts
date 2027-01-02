// Supabase Edge Function: daily-token
//
// Mints a Daily.co meeting token for the signed-in caller and returns the room
// URL. The Daily API key never reaches the client: it lives here as the
// DAILY_API_KEY secret.
//
// Deploy:
//   supabase secrets set DAILY_API_KEY="..."
//   supabase functions deploy daily-token
//
// Request  (POST, Authorization: Bearer <supabase access token>):
//   { "title": "My stream", "mode": "video" | "audio" }
//   { "room": "existing-room" }   // join somebody else's stream
// Response:
//   { "url": "https://<sub>.daily.co/<room>", "token": "<meeting token>",
//     "room": "<room name>", "isOwner": true|false }
//
// `isOwner` is decided here, from `live_sessions`, not from the request: a host
// gets owner rights on their own room, and a viewer gets a plain participant
// token for everyone else's. Handing every caller `is_owner: true` (which is
// what this function used to do) let any viewer mute the host or eject the room.

// `npm:` specifiers are resolved at deploy time and vendored by the Edge
// Runtime. The previous `https://esm.sh/...` imports were fetched at cold
// start, so an esm.sh hiccup turned into WORKER_ERROR on every request.
import { createClient } from 'npm:@supabase/supabase-js@2';

const DAILY_API = 'https://api.daily.co/v1';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}

// Daily room names must be a URL-safe slug.
function slug(title: string, owner: string) {
  const base = (title || 'live')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const suffix = owner.replace(/-/g, '').slice(0, 8);
  return `${base || 'live'}-${suffix}`;
}

async function daily(path: string, init: RequestInit, key: string) {
  const res = await fetch(`${DAILY_API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) {
    throw new Error(data?.error || data?.info || `daily ${res.status}`);
  }
  return data;
}

const handler = async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const key = Deno.env.get('DAILY_API_KEY');
  if (!key) return json({ error: 'server_misconfigured', detail: 'DAILY_API_KEY not set' }, 500);

  // Identify the caller from their Supabase JWT. The anon key alone is not
  // enough: we need a real user id so the token can be scoped to them.
  const authHeader = req.headers.get('Authorization') || '';
  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_ANON_KEY')!,
    { global: { headers: { Authorization: authHeader } } },
  );
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return json({ error: 'not_authenticated' }, 401);

  let body: { title?: string; mode?: string; room?: string } = {};
  try {
    body = await req.json();
  } catch {
    // empty body is fine; fall back to defaults
  }

  const roomName = (body.room || slug(body.title || 'live', user.id)).slice(0, 60);

  // Who owns this room? `live_sessions` is the register the Watch tab reads and
  // the only trustworthy answer: it is written by start_live_session(), which
  // takes the host from auth.uid(). A room with no row yet is being created by
  // this caller, so they are its host.
  // The name shown in the room comes from the profile, not the email: an email
  // address visible to every other participant is a privacy leak.
  const { data: profile } = await supabase
    .from('profiles').select('name').eq('id', user.id).maybeSingle();
  const displayName = profile?.name || 'sqawk user';

  const { data: session } = await supabase
    .from('live_sessions')
    .select('host_id, status')
    .eq('room', roomName)
    .maybeSingle();

  // Naming a room means joining it; only a caller who supplies a title is
  // starting one. The distinction decides what a missing row means: a host
  // whose room is not registered yet is creating it, while a caller naming
  // somebody else's room is a viewer and gets nothing.
  const joining = typeof body.room === 'string' && body.room.trim().length > 0;
  const isOwner = session ? session.host_id === user.id : !joining;

  // A viewer is joining a stream that must exist. Minting a token for any room
  // name would let a caller spin up rooms on the owner's Daily account, and an
  // owner token for any room name would let them mute or eject its real host.
  if (joining && !session) {
    return json({ error: 'stream_not_found', detail: 'That live stream does not exist.', room: roomName }, 404);
  }
  if (!isOwner && session.status === 'ended') {
    return json({ error: 'stream_ended', detail: 'That live stream has ended.', room: roomName }, 410);
  }

  try {
    // Create the room if it does not exist yet. `get` first so a second caller
    // (a viewer joining the same stream) reuses the room instead of erroring.
    let room;
    try {
      room = await daily(`/rooms/${roomName}`, { method: 'GET' }, key);
    } catch (e) {
      // Only a host creates rooms, and only for the name the register gives
      // them. A viewer rethrowing keeps rooms out of our Daily account.
      if (!isOwner) throw e;
      room = await daily('/rooms', {
        method: 'POST',
        body: JSON.stringify({
          name: roomName,
          privacy: 'public',
          properties: {
            // Audio-only rooms start with the camera off for everyone.
            start_video_off: body.mode === 'audio',
            start_audio_off: false,
            enable_chat: true,
            exp: Math.floor(Date.now() / 1000) + 60 * 60 * 4, // 4h
          },
        }),
      }, key);
    }

    // A viewer's token has no owner rights: Daily refuses owner-only actions
    // (mute others, eject) for it, so a participant cannot take over the room.
    const token = await daily('/meeting-tokens', {
      method: 'POST',
      body: JSON.stringify({
        properties: {
          room_name: roomName,
          user_name: displayName,
          ...(isOwner ? { is_owner: true } : { enable_screenshare: true }),
          exp: Math.floor(Date.now() / 1000) + 60 * 60 * 4,
        },
      }),
    }, key);

    return json({ url: room.url, token: token.token, room: roomName, isOwner });
  } catch (e) {
    return json({ error: 'daily_request_failed', detail: String((e as Error)?.message || e) }, 502);
  }
};

Deno.serve(async (req) => {
  try {
    return await handler(req);
  } catch (e) {
    // An uncaught throw would be reported as an opaque WORKER_ERROR. A 500 is
    // correct either way (Stripe retries, the client shows an error), but this
    // response says what actually broke.
    return json({ error: 'unhandled', detail: String((e as Error)?.message || e) }, 500);
  }
});
