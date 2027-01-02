// Edge functions answer `{ error, detail }` with a non-2xx status, and
// supabase-js throws a FunctionsHttpError whose `message` is the generic
// "Edge Function returned a non-2xx status code". The sentence the user needs
// ("DAILY_API_KEY not set", "stripe_request_failed") is only in the body, so
// read it out before falling back to the generic message.
export async function functionError(err, fallback = 'The server refused the request.') {
  const res = err?.context;
  if (res && typeof res.clone === 'function') {
    try {
      const body = await res.clone().json();
      if (body?.detail) return String(body.detail);
      if (body?.error) return String(body.error);
    } catch {
      // not JSON, or already consumed
    }
  }
  return err?.message || fallback;
}
