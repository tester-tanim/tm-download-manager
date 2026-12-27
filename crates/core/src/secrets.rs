//! Secrets at rest are encrypted with Windows DPAPI: only the same Windows user on the same
//! computer can read them back.

const PREFIX: &str = "dpapi1:";

/// `plain` sealed for storage. Empty stays empty, and already sealed text is left alone.
pub fn seal(plain: &str) -> String {
    if plain.is_empty() || plain.starts_with(PREFIX) {
        return plain.to_string();
    }
    match protect(plain.as_bytes()) {
        Some(blob) => format!("{PREFIX}{}", hex::encode(blob)),
        // Never written in the clear: a secret that can't be sealed is not kept.
        None => {
            tracing::error!("DPAPI could not seal a secret; it is not stored");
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

fn protect(data: &[u8]) -> Option<Vec<u8>> {
    dpapi(data, true)
}

fn unprotect(data: &[u8]) -> Option<Vec<u8>> {
    dpapi(data, false)
}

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
        assert_eq!(open("dpapi1:00ff"), "");
    }
}
