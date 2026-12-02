// DigitalOcean Spaces (S3-compatible) storage for customer documents.
//
// Uploads the same way as our other apps' "DigitalOcean CDN" uploads (aws-sdk
// v2, path-style addressing, s3.upload), which work on App Platform.
//
// Required env vars:
//   DO_SPACES_KEY, DO_SPACES_SECRET, DO_SPACES_ENDPOINT, DO_SPACES_BUCKET
// Optional:
//   DO_SPACES_CDN_ENDPOINT (public URL base — falls back to the origin endpoint)
//   DO_SPACES_FOLDER       (key prefix, e.g. "srf")
const crypto = require('crypto');
const AWS = require('aws-sdk');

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
// accepted too — the bucket goes in the path, so it is stripped here.
const regionEndpoint = (() => {
  const url = trimSlash(withProtocol(DO_SPACES_ENDPOINT || ''));
  if (!DO_SPACES_BUCKET) return url;
  return url.replace(new RegExp(`^(https?://)${DO_SPACES_BUCKET.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.`, 'i'), '$1');
})();

// Spaces regions look like "blr1" in "https://blr1.digitaloceanspaces.com"
const regionFromEndpoint = (endpoint = '') => {
  const match = withProtocol(endpoint).match(/^https?:\/\/([^.]+)\./i);
  return match ? match[1] : 'blr1';
};

const s3 = isConfigured
  ? new AWS.S3({
    endpoint: new AWS.Endpoint(regionEndpoint),
    accessKeyId: DO_SPACES_KEY,
    secretAccessKey: DO_SPACES_SECRET,
    s3ForcePathStyle: true,
    signatureVersion: 'v4',
    region: regionFromEndpoint(regionEndpoint),
    // Fail with a readable error rather than hang until the gateway gives up
    httpOptions: { connectTimeout: 5000, timeout: 20000 },
    maxRetries: 1
  })
  : null;

// Say at startup which storage uploads go to (never the key or secret)
if (isConfigured) {
  console.log('File storage: DigitalOcean Spaces', {
    endpoint: regionEndpoint,
    bucket: DO_SPACES_BUCKET,
    cdn: DO_SPACES_CDN_ENDPOINT || '(none — origin URL)',
    folder: DO_SPACES_FOLDER || '(none)'
  });
} else {
  const missing = ['DO_SPACES_KEY', 'DO_SPACES_SECRET', 'DO_SPACES_ENDPOINT', 'DO_SPACES_BUCKET'].filter((name) => !process.env[name]);
  console.warn(`File storage: NOT configured — missing ${missing.join(', ')}`);
}

const sanitiseName = (name = 'file') =>
  name.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(-80) || 'file';

// The public URL a stored object is served from
const publicUrl = (key) => {
  const base = DO_SPACES_CDN_ENDPOINT
    ? trimSlash(withProtocol(DO_SPACES_CDN_ENDPOINT))
    : `${regionEndpoint.replace(/^(https?:\/\/)/i, `$1${DO_SPACES_BUCKET}.`)}`;
  return `${base}/${key}`;
};

// Uploads a buffer and returns { url, key, name }
const uploadFile = async (file, folder = '') => {
  if (!isConfigured) {
    throw new Error('File storage is not configured. Set the DO_SPACES_* environment variables.');
  }

  const prefix = [DO_SPACES_FOLDER, folder].filter(Boolean).join('/');
  const key = [prefix, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${sanitiseName(file.originalname)}`]
    .filter(Boolean)
    .join('/');

  console.log('Uploading to DigitalOcean Spaces:', { bucket: DO_SPACES_BUCKET, key, contentType: file.mimetype, bytes: file.size });
  try {
    await s3.upload({
      Bucket: DO_SPACES_BUCKET,
      Key: key,
      Body: file.buffer,
      ACL: 'public-read',
      ContentType: file.mimetype,
      CacheControl: 'public, max-age=31536000'
    }).promise();
  } catch (error) {
    console.error('DigitalOcean Spaces upload error:', error);
    const host = regionEndpoint.replace(/^https?:\/\//i, '');
    const reason = error?.message && error.message !== 'UnknownError' ? error.message : (error?.code || 'Unknown storage error');
    throw new Error(`File storage error at ${host}: ${reason}${error?.statusCode ? ` (HTTP ${error.statusCode})` : ''}`);
  }

  const url = publicUrl(key);
  console.log('Upload to DigitalOcean Spaces successful:', url);
  return { url, key, name: file.originalname };
};

const deleteFile = async (key) => {
  if (!isConfigured || !key) return;
  await s3.deleteObject({ Bucket: DO_SPACES_BUCKET, Key: key }).promise();
};

module.exports = { isConfigured, uploadFile, deleteFile, publicUrl };
