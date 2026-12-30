// School files are kept in Cloudflare R2 through the `files` function. The existing
// sb.storage calls are routed there; older files, and everything until R2 is set up,
// still go to Supabase Storage.
(() => {
  const BASE = SUPABASE_URL + '/functions/v1/files';
  const BUCKETS = ['branding', 'profile-photos', 'student-photos', 'student-documents', 'payment-proofs'];
  const inR2 = new Set();

  async function call(body) {
    const { data: { session } } = await sb.auth.getSession();
    const form = body instanceof FormData;
    try {
      const res = await fetch(BASE, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + (session?.access_token || SUPABASE_KEY), apikey: SUPABASE_KEY, ...(form ? {} : { 'Content-Type': 'application/json' }) },
        body: form ? body : JSON.stringify(body)
      });
      if (res.status === 404) return { notConfigured: true };
      return await res.json();
    } catch (e) { return { notConfigured: true }; }
  }

  const storage = sb.storage;
  const from = storage.from.bind(storage);
  const wrapped = bucket => {
    const real = from(bucket);
    if (!BUCKETS.includes(bucket)) return real;
    const upload = real.upload.bind(real), publicUrl = real.getPublicUrl.bind(real),
      signedUrl = real.createSignedUrl.bind(real), remove = real.remove.bind(real);
    real.upload = async (path, file, options) => {
      const form = new FormData();
      form.append('action', 'upload'); form.append('bucket', bucket); form.append('path', path); form.append('file', file);
      const res = await call(form);
      if (res.notConfigured) return upload(path, file, options);
      if (res.error) return { data: null, error: { message: res.error } };
      inR2.add(bucket + '/' + path);
      return { data: { path }, error: null };
    };
    real.getPublicUrl = path => inR2.has(bucket + '/' + path)
      ? { data: { publicUrl: `${BASE}/${bucket}/${path.split('/').map(encodeURIComponent).join('/')}` } }
      : publicUrl(path);
    real.createSignedUrl = async (path, expires) => {
      const res = await call({ action: 'sign', bucket, name: path, expires });
      return res.url ? { data: { signedUrl: res.url }, error: null } : signedUrl(path, expires);
    };
    real.remove = async names => {
      await call({ action: 'remove', bucket, names });
      return remove(names);
    };
    return real;
  };
  storage.from = wrapped;
  // supabase-js may hand out a new storage client each time, so keep this one.
  Object.defineProperty(sb, 'storage', { value: storage, configurable: true });

  // Super Admin: copy the files already in Supabase to R2. Originals are kept.
  window.crsMoveFiles = async btn => {
    const note = document.getElementById('saMoveFilesNote');
    btn.disabled = true;
    let total = 0, res;
    do {
      note.textContent = `Moving files… ${total} done`;
      res = await call({ action: 'migrate' });
      total += res.moved || 0;
    } while (res.moved && res.remaining);
    btn.disabled = false;
    note.textContent = res.notConfigured ? 'Cloudflare storage is not set up yet.'
      : res.error ? res.error
      : res.remaining ? `${total} moved, ${res.remaining} could not be moved.`
      : `${total} moved. All files are on Cloudflare.`;
  };
})();
