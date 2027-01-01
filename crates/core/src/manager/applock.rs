//! The optional password for the window. It keeps other people at this computer from using the
//! app; it does not encrypt anything, neither the list nor the files.

use anyhow::{Result, anyhow};
use pbkdf2::pbkdf2_hmac;
use sha2::Sha256;

use super::Core;

const KEY: &str = "appLock";
const ROUNDS: u32 = 300_000;

fn hash(password: &str, salt: &[u8], rounds: u32) -> [u8; 32] {
    let mut out = [0; 32];
    pbkdf2_hmac::<Sha256>(password.as_bytes(), salt, rounds, &mut out);
    out
}

fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn matches(stored: &str, password: &str) -> bool {
    let mut parts = stored.split('$');
    let (Some(rounds), Some(salt), Some(want)) = (parts.next(), parts.next(), parts.next()) else {
        return false;
    };
    let (Ok(rounds), Ok(salt), Ok(want)) =
        (rounds.parse::<u32>(), hex::decode(salt), hex::decode(want))
    else {
        return false;
    };
    rounds > 0 && same(&hash(password, &salt, rounds), &want)
}

impl Core {
    fn lock_hash(&self) -> Option<String> {
        match self.0.db.get_setting(KEY) {
            Ok(stored) => stored.filter(|s| !s.is_empty()),
            Err(e) => {
                tracing::error!("app password: {e}");
                None
            }
        }
    }

    /// Whether the window asks for a password.
    pub fn has_password(&self) -> bool {
        self.lock_hash().is_some()
    }

    /// Whether `password` opens the window. Slow on purpose: call it off the main thread.
    pub fn check_password(&self, password: &str) -> bool {
        self.lock_hash().is_none_or(|h| matches(&h, password))
    }

    /// Sets the password, or removes it when `new` is empty. `current` has to fit first.
    pub fn set_password(&self, current: &str, new: &str) -> Result<()> {
        if !self.check_password(current) {
            return Err(anyhow!("The current password is not right"));
        }
        let stored = if new.is_empty() {
            String::new()
        } else {
            let mut salt = [0u8; 16];
            getrandom::fill(&mut salt).map_err(|e| anyhow!("no random source: {e}"))?;
            format!(
                "{ROUNDS}${}${}",
                hex::encode(salt),
                hex::encode(hash(new, &salt, ROUNDS))
            )
        };
        self.0.db.set_setting(KEY, &stored)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_password_fits() {
        let salt = [7u8; 16];
        let stored = format!(
            "10${}${}",
            hex::encode(salt),
            hex::encode(hash("খোলো", &salt, 10))
        );
        assert!(matches(&stored, "খোলো"));
        assert!(!matches(&stored, "খোল"));
        assert!(!matches(&stored, ""));
        for broken in ["", "10", "10$zz$00", "0$00$00", "x$00$00"] {
            assert!(!matches(broken, ""), "{broken}");
        }
    }
}
