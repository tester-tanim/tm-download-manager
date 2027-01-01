//! Secrets at rest are encrypted. Windows: DPAPI, so only the same Windows user on the same
//! computer can read them back. Elsewhere: AES-256-GCM with a random key in a file of the data
//! folder that only the user's own account can read. That keeps passwords out of copies of the
//! database (exports, backups); it can't hide them from other programs of the same user.

#[cfg(windows)]
const PREFIX: &str = "dpapi1:";
#[cfg(not(windows))]
const PREFIX: &str = "key1:";

/// `plain` sealed for storage. Empty stays empty, and already sealed text is left alone.
pub fn seal(plain: &str) -> String {
    if plain.is_empty() || plain.starts_with(PREFIX) {
        return plain.to_string();
    }
    match protect(plain.as_bytes()) {
        Some(blob) => format!("{PREFIX}{}", hex::encode(blob)),
        // Never written in the clear: a secret that can't be sealed is not kept.
        None => {
            tracing::error!("a secret could not be sealed; it is not stored");
            String::new()
        }
    }
}

/// The text of a stored value. Values without the seal are returned as they are.
pub fn open(stored: &str) -> String {
    let Some(sealed) = stored.strip_prefix(PREFIX) else {
        return stored.to_string();
    };
    hex::decode(sealed)
        .ok()
        .and_then(|blob| unprotect(&blob))
        .and_then(|data| String::from_utf8(data).ok())
        .unwrap_or_else(|| {
            tracing::error!("a stored secret could not be read on this computer");
            String::new()
        })
}

#[cfg(not(windows))]
use keyfile::{protect, unprotect};

#[cfg(not(windows))]
mod keyfile {
    use std::io::Write;
    use std::path::Path;
    use std::sync::OnceLock;

    use aws_lc_rs::aead::{AES_256_GCM, Aad, NONCE_LEN, Nonce, RandomizedNonceKey};

    const KEY_LEN: usize = 32;

    pub fn protect(data: &[u8]) -> Option<Vec<u8>> {
        let mut sealed = data.to_vec();
        let nonce = key()?
            .seal_in_place_append_tag(Aad::empty(), &mut sealed)
            .ok()?;
        let mut out = nonce.as_ref().to_vec();
        out.append(&mut sealed);
        Some(out)
    }

    pub fn unprotect(data: &[u8]) -> Option<Vec<u8>> {
        let (nonce, sealed) = data.split_at_checked(NONCE_LEN)?;
        let nonce = Nonce::try_assume_unique_for_key(nonce).ok()?;
        let mut sealed = sealed.to_vec();
        let plain = key()?
            .open_in_place(nonce, Aad::empty(), &mut sealed)
            .ok()?;
        Some(plain.to_vec())
    }

    fn key() -> Option<&'static RandomizedNonceKey> {
        static KEY: OnceLock<Option<RandomizedNonceKey>> = OnceLock::new();
        KEY.get_or_init(|| {
            let bytes = load(&crate::paths::data_dir().join("secret.key"))
                .map_err(|e| tracing::error!("the key for stored passwords: {e}"))
                .ok()?;
            RandomizedNonceKey::new(&AES_256_GCM, &bytes).ok()
        })
        .as_ref()
    }

    /// The key, made on first use. It is written under another name and linked into place, so a
    /// second process never reads half a key or replaces the first one's.
    pub(super) fn load(path: &Path) -> std::io::Result<[u8; KEY_LEN]> {
        let read = || -> std::io::Result<[u8; KEY_LEN]> {
            std::fs::read(path)?
                .try_into()
                .map_err(|_| std::io::Error::other("the key file is damaged"))
        };
        match read() {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            other => return other,
        }
        let dir = path.parent().unwrap_or(Path::new("."));
        std::fs::create_dir_all(dir)?;
        let mut key = [0u8; KEY_LEN];
        getrandom::fill(&mut key).map_err(|e| std::io::Error::other(e.to_string()))?;
        // tempfile makes files that only their owner can read.
        let mut file = tempfile::NamedTempFile::new_in(dir)?;
        file.write_all(&key)?;
        file.as_file().sync_all()?;
        match file.persist_noclobber(path) {
            Ok(_) => Ok(key),
            Err(e) if e.error.kind() == std::io::ErrorKind::AlreadyExists => read(),
            Err(e) => Err(e.error),
        }
    }
}

#[cfg(windows)]
fn protect(data: &[u8]) -> Option<Vec<u8>> {
    dpapi(data, true)
}

#[cfg(windows)]
fn unprotect(data: &[u8]) -> Option<Vec<u8>> {
    dpapi(data, false)
}

#[cfg(windows)]
fn dpapi(data: &[u8], protect: bool) -> Option<Vec<u8>> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
    };

    let input = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(data.len()).ok()?,
        pbData: data.as_ptr().cast_mut(),
    };
    let mut output = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: std::ptr::null_mut(),
    };
    // SAFETY: `input` points at `data` for the length of the call, which only reads it. On
    // success the system allocates `output`, which is copied out and freed below.
    unsafe {
        let ok = if protect {
            CryptProtectData(
                &input,
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &input,
                std::ptr::null_mut(),
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        };
        if ok == 0 {
            return None;
        }
        let out = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        LocalFree(output.pbData.cast());
        Some(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn secrets_round_trip_and_are_not_readable_as_stored() {
        let sealed = seal("p@ss wörd");
        assert!(sealed.starts_with(PREFIX), "{sealed}");
        assert!(!sealed.contains("p@ss"));
        assert_eq!(open(&sealed), "p@ss wörd");
        assert_eq!(seal(&sealed), sealed);
        assert_eq!(seal(""), "");
        assert_eq!(open("plain"), "plain");
        assert_eq!(open(&format!("{PREFIX}00ff")), "");
        // The same text never looks the same twice.
        assert_ne!(seal("same"), seal("same"));
    }

    #[cfg(unix)]
    #[test]
    fn the_key_file_is_private_and_kept() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("data").join("secret.key");
        let key = super::keyfile::load(&path).unwrap();
        assert_eq!(super::keyfile::load(&path).unwrap(), key);
        let mode = std::fs::metadata(&path).unwrap().permissions().mode();
        assert_eq!(mode & 0o077, 0, "{mode:o}");
        std::fs::write(&path, b"short").unwrap();
        assert!(
            super::keyfile::load(&path).is_err(),
            "a damaged key isn't replaced"
        );
    }
}
