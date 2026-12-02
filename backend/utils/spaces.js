// DigitalOcean Spaces (S3-compatible) storage for customer documents.
//
// Required env vars:
//   DO_SPACES_KEY, DO_SPACES_SECRET, DO_SPACES_ENDPOINT, DO_SPACES_BUCKET
// Optional:
//   DO_SPACES_CDN_ENDPOINT (public URL base — falls back to the origin endpoint)
//   DO_SPACES_FOLDER       (key prefix, e.g. "srf")
const crypto = require('crypto');
const { S3Client, PutObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');

const {
  DO_SPACES_KEY,
  DO_SPACES_SECRET,
  DO_SPACES_ENDPOINT,
  DO_SPACES_CDN_ENDPOINT,
  DO_SPACES_BUCKET,
  DO_SPACES_FOLDER
} = process.env;

const isConfigured = Boolean(
  DO_SPACES_KEY && DO_SPACES_SECRET && DO_SPACES_ENDPOINT && DO_SPACES_BUCKET
);

const withProtocol = (url = '') => (/^https?:\/\//i.test(url) ? url : `https://${url}`);
const trimSlash = (url = '') => url.replace(/\/+$/, '');

// The endpoint is the region origin ("https://blr1.digitaloceanspaces.com").
// The bucket URL copied from the DO panel ("https://<bucket>.blr1...") is
// accepted too — the SDK adds the bucket itself, so it is stripped here.
const regionEndpoint = (() => {
  const url = trimSlash(withProtocol(DO_SPACES_ENDPOINT || ''));
  if (!DO_SPACES_BUCKET) return url;
  return url.replace(new RegExp(`^(https?://)${DO_SPACES_BUCKET.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.`, 'i'), '$1');
})();

// Spaces regions look like "blr1" in "https://blr1.digitaloceanspaces.com"
const regionFromEndpoint = (endpoint = '') => {
  const match = withProtocol(endpoint).match(/^https?:\/\/([^.]+)\./i);
  return match ? match[1] : 'us-east-1';
};

let client = null;
if (isConfigured) {
  client = new S3Client({
    endpoint: regionEndpoint,
    region: regionFromEndpoint(regionEndpoint),
    forcePathStyle: false,
    credentials: {
      accessKeyId: DO_SPACES_KEY,
      secretAccessKey: DO_SPACES_SECRET
    },
    // SDK v3.729+ adds CRC32 checksum headers to every PutObject by default,
    // which S3-compatible stores such as Spaces can reject. Only send them
    // when an operation actually requires one.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    // Fail fast with a JSON error instead of hanging until the platform's
    // gateway times out (which reaches the browser as a bare network error)
    // Kept well under the platform gateway's own limit (it answers 504 first)
    requestHandler: { connectionTimeout: 5000, requestTimeout: 20000 },
    maxAttempts: 1
  });
}

// Spaces error bodies often carry only a <Code>, which the SDK turns into the
// message "UnknownError". Give the admin something they can act on.
const describeError = (error) => {
  const code = error?.Code || error?.name;
  const status = error?.$metadata?.httpStatusCode;
  const message = error?.message && error.message !== 'UnknownError' ? error.message : '';
  if (code === 'TimeoutError' || /ETIMEDOUT|ECONNREFUSED|ENOTFOUND|EAI_AGAIN/.test(error?.code || '')) {
    const host = regionEndpoint.replace(/^https?:\/\//i, '');
    return `File storage at ${host} could not be reached (${error?.code || code}). Check DO_SPACES_ENDPOINT.`;
  }
  const parts = [message || code || 'Unknown storage error', status && `HTTP ${status}`].filter(Boolean);
  return `File storage error: ${parts.join(' — ')}`;
};

const sanitiseName = (name = 'file') =>
  name.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(-80) || 'file';

// The public URL a stored object is served from
const publicUrl = (key) => {
  const base = DO_SPACES_CDN_ENDPOINT
    ? trimSlash(withProtocol(DO_SPACES_CDN_ENDPOINT))
    : `${regionEndpoint.replace(/^(https?:\/\/)/i, `$1${DO_SPACES_BUCKET}.`)}`;
  return `${base}/${key}`;
};

// The SDK's socket timeout does not cover a server that accepts the body and
// never answers, so the whole call is capped here
const UPLOAD_TIMEOUT_MS = 15000;

// Uploads a buffer and returns { url, key, name }
const uploadFile = async (file, folder = '') => {
  if (!isConfigured) {
    throw new Error('File storage is not configured. Set the DO_SPACES_* environment variables.');
  }

  const prefix = [DO_SPACES_FOLDER, folder].filter(Boolean).join('/');
  const key = [prefix, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${sanitiseName(file.originalname)}`]
    .filter(Boolean)
    .join('/');

  try {
    await client.send(new PutObjectCommand({
      Bucket: DO_SPACES_BUCKET,
      Key: key,
      Body: file.buffer,
      ContentType: file.mimetype,
      ACL: 'public-read'
    }), { abortSignal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS) });
  } catch (error) {
    console.error('Spaces upload failed:', error);
    if (error?.name === 'AbortError' || error?.name === 'TimeoutError') {
      const host = regionEndpoint.replace(/^https?:\/\//i, '');
      throw new Error(`File storage at ${host} did not respond within ${UPLOAD_TIMEOUT_MS / 1000}s. Check the DO_SPACES_* settings.`);
    }
    throw new Error(describeError(error));
  }

  return { url: publicUrl(key), key, name: file.originalname };
};

const deleteFile = async (key) => {
  if (!isConfigured || !key) return;
  await client.send(new DeleteObjectCommand({ Bucket: DO_SPACES_BUCKET, Key: key }));
};

module.exports = { isConfigured, uploadFile, deleteFile, publicUrl };
