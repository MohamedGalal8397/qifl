//! Cryptographic primitives. Nothing here touches disk or the UI.

use aes_gcm::aead::{Aead, Payload};
use aes_gcm::{Aes256Gcm, KeyInit, Nonce};
use argon2::{Algorithm, Argon2, Params, Version};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use hmac::{Hmac, Mac};
use rand::{Rng, RngCore};
use serde::{Deserialize, Serialize};
use sha1::Sha1;
use sha2::Sha256;
use zeroize::{Zeroize, ZeroizeOnDrop};

use crate::error::{Error, Result};

/// Iterations of the original PBKDF2 vault format. Used only to read old vaults.
pub const LEGACY_PBKDF2_ROUNDS: u32 = 310_000;
const BASE32: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/// A 256-bit key that is wiped from memory when dropped.
#[derive(Clone, Zeroize, ZeroizeOnDrop)]
pub struct Key([u8; 32]);

impl Key {
    pub fn random() -> Self {
        let mut bytes = [0u8; 32];
        rand::rngs::OsRng.fill_bytes(&mut bytes);
        Key(bytes)
    }
    pub fn from_slice(bytes: &[u8]) -> Result<Self> {
        let array: [u8; 32] = bytes.try_into().map_err(|_| Error::Corrupt)?;
        Ok(Key(array))
    }
    pub fn as_bytes(&self) -> &[u8; 32] {
        &self.0
    }
}

/// Key-derivation settings. Stored with each wrapped key so they can be raised later.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Kdf {
    pub alg: KdfAlg,
    pub m: u32,
    pub t: u32,
    pub p: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum KdfAlg {
    Argon2id,
}

impl Kdf {
    /// 64 MiB, 3 passes, one lane.
    pub const STANDARD: Kdf = Kdf { alg: KdfAlg::Argon2id, m: 64 * 1024, t: 3, p: 1 };
    /// Deliberately weak, for fast unit tests only.
    #[cfg(test)]
    pub const TEST: Kdf = Kdf { alg: KdfAlg::Argon2id, m: 8, t: 1, p: 1 };

    pub fn derive(&self, secret: &[u8], salt: &[u8]) -> Result<Key> {
        // Refuse hostile parameters from a tampered file before allocating memory.
        if self.m > 4 * 1024 * 1024 || self.t > 64 || self.p > 16 {
            return Err(Error::Corrupt);
        }
        let params = Params::new(self.m, self.t, self.p, Some(32)).map_err(|_| Error::Corrupt)?;
        let mut out = [0u8; 32];
        Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
            .hash_password_into(secret, salt, &mut out)
            .map_err(|_| Error::Corrupt)?;
        let key = Key(out);
        out.zeroize();
        Ok(key)
    }

    /// Authenticated header text, so a changed parameter fails decryption.
    pub fn aad(&self, purpose: &str, salt: &str) -> String {
        // "daftar:" is the app's old name. It is part of every existing vault's key, so it stays.
        format!("daftar:{purpose}:argon2id:{}:{}:{}:{salt}", self.m, self.t, self.p)
    }
}

pub fn legacy_pbkdf2(password: &[u8], salt: &[u8]) -> Key {
    let mut out = [0u8; 32];
    pbkdf2::pbkdf2_hmac::<Sha256>(password, salt, LEGACY_PBKDF2_ROUNDS, &mut out);
    let key = Key(out);
    out.zeroize();
    key
}

/// AES-256-GCM ciphertext with its nonce.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Sealed {
    pub iv: String,
    pub data: String,
}

pub fn seal(key: &Key, plain: &[u8], aad: &[u8]) -> Result<Sealed> {
    let mut iv = [0u8; 12];
    rand::rngs::OsRng.fill_bytes(&mut iv);
    let cipher = Aes256Gcm::new_from_slice(key.as_bytes()).map_err(|_| Error::Corrupt)?;
    let data = cipher
        .encrypt(Nonce::from_slice(&iv), Payload { msg: plain, aad })
        .map_err(|_| Error::Corrupt)?;
    Ok(Sealed { iv: B64.encode(iv), data: B64.encode(data) })
}

pub fn open(key: &Key, sealed: &Sealed, aad: &[u8]) -> Result<Vec<u8>> {
    let iv = B64.decode(&sealed.iv).map_err(|_| Error::Corrupt)?;
    let data = B64.decode(&sealed.data).map_err(|_| Error::Corrupt)?;
    if iv.len() != 12 {
        return Err(Error::Corrupt);
    }
    let cipher = Aes256Gcm::new_from_slice(key.as_bytes()).map_err(|_| Error::Corrupt)?;
    cipher
        .decrypt(Nonce::from_slice(&iv), Payload { msg: &data, aad })
        .map_err(|_| Error::WrongPassword)
}

pub fn random_b64(len: usize) -> String {
    let mut bytes = vec![0u8; len];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    B64.encode(&bytes)
}

pub fn b64_decode(text: &str) -> Result<Vec<u8>> {
    B64.decode(text).map_err(|_| Error::Corrupt)
}

/// Compares secrets without leaking the position of the first difference.
pub fn constant_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |diff, (x, y)| diff | (x ^ y)) == 0
}

pub fn base32_encode(bytes: &[u8]) -> String {
    let mut out = String::new();
    let (mut buffer, mut bits) = (0u32, 0u32);
    for &byte in bytes {
        buffer = (buffer << 8) | byte as u32;
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            out.push(BASE32[((buffer >> bits) & 31) as usize] as char);
        }
    }
    if bits > 0 {
        out.push(BASE32[((buffer << (5 - bits)) & 31) as usize] as char);
    }
    out
}

pub fn base32_decode(text: &str) -> Result<Vec<u8>> {
    let mut out = Vec::new();
    let (mut buffer, mut bits) = (0u32, 0u32);
    for ch in text.bytes().filter(|c| *c != b'=' && *c != b' ' && *c != b'-') {
        let value = BASE32
            .iter()
            .position(|c| *c == ch.to_ascii_uppercase())
            .ok_or(Error::Corrupt)? as u32;
        buffer = (buffer << 5) | value;
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            out.push((buffer >> bits) as u8);
            buffer &= (1 << bits) - 1;
        }
    }
    Ok(out)
}

/// A random password with every character class, leaving out look-alikes such as 0/O and l/1.
pub fn generate_password(length: usize) -> String {
    const SETS: [&[u8]; 4] = [b"abcdefghijkmnpqrstuvwxyz", b"ABCDEFGHJKLMNPQRSTUVWXYZ", b"23456789", b"!@#$%^&*-_=+?"];
    let length = length.clamp(12, 64);
    let all: Vec<u8> = SETS.concat();
    let mut rng = rand::rngs::OsRng;
    loop {
        let bytes: Vec<u8> = (0..length).map(|_| all[rng.gen_range(0..all.len())]).collect();
        if SETS.iter().all(|set| bytes.iter().any(|b| set.contains(b))) {
            return String::from_utf8(bytes).expect("ASCII by construction");
        }
    }
}

/// A recovery code: 160 random bits, shown in groups of four characters.
pub fn new_recovery_code() -> String {
    let mut bytes = [0u8; 20];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    let text = base32_encode(&bytes);
    bytes.zeroize();
    text.as_bytes()
        .chunks(4)
        .map(|chunk| std::str::from_utf8(chunk).unwrap_or_default())
        .collect::<Vec<_>>()
        .join("-")
}

/// Removes formatting, so a code can be typed with or without separators.
pub fn normalize_recovery_code(code: &str) -> String {
    code.chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_uppercase())
        .collect()
}

/// RFC 6238 TOTP with SHA-1, 30-second steps and six digits (authenticator-app default).
pub fn totp(secret: &[u8], unix_seconds: i64) -> String {
    let counter = (unix_seconds.max(0) as u64) / 30;
    format!("{:06}", hotp(secret, counter) % 1_000_000)
}

fn hotp(secret: &[u8], counter: u64) -> u32 {
    let mut mac = <Hmac<Sha1> as Mac>::new_from_slice(secret).expect("HMAC accepts any key size");
    mac.update(&counter.to_be_bytes());
    let hash = mac.finalize().into_bytes();
    let offset = (hash[19] & 15) as usize;
    u32::from_be_bytes([hash[offset], hash[offset + 1], hash[offset + 2], hash[offset + 3]]) & 0x7fff_ffff
}

/// Accepts one 30-second step either side, to tolerate a slightly wrong clock.
pub fn totp_verify(secret: &[u8], code: &str, unix_seconds: i64) -> bool {
    let code = code.trim();
    [-30i64, 0, 30]
        .iter()
        .any(|step| constant_eq(totp(secret, unix_seconds + step).as_bytes(), code.as_bytes()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seal_round_trip_uses_a_new_nonce() {
        let key = Key::random();
        let a = seal(&key, b"secret", b"h").unwrap();
        let b = seal(&key, b"secret", b"h").unwrap();
        assert_ne!(a.iv, b.iv);
        assert_eq!(open(&key, &a, b"h").unwrap(), b"secret");
    }

    #[test]
    fn wrong_key_is_rejected() {
        let sealed = seal(&Key::random(), b"secret", b"h").unwrap();
        assert!(matches!(open(&Key::random(), &sealed, b"h"), Err(Error::WrongPassword)));
    }

    #[test]
    fn changing_authenticated_header_is_rejected() {
        let key = Key::random();
        let sealed = seal(&key, b"secret", b"m=65536").unwrap();
        assert!(open(&key, &sealed, b"m=8").is_err());
    }

    #[test]
    fn changing_ciphertext_is_rejected() {
        let key = Key::random();
        let mut sealed = seal(&key, b"secret", b"h").unwrap();
        let mut bytes = B64.decode(&sealed.data).unwrap();
        bytes[0] ^= 1;
        sealed.data = B64.encode(bytes);
        assert!(open(&key, &sealed, b"h").is_err());
    }

    #[test]
    fn argon2_depends_on_password_and_salt() {
        let base = Kdf::TEST.derive(b"password", b"saltsalt").unwrap();
        assert_eq!(base.as_bytes(), Kdf::TEST.derive(b"password", b"saltsalt").unwrap().as_bytes());
        assert_ne!(base.as_bytes(), Kdf::TEST.derive(b"Password", b"saltsalt").unwrap().as_bytes());
        assert_ne!(base.as_bytes(), Kdf::TEST.derive(b"password", b"saltSALT").unwrap().as_bytes());
    }

    #[test]
    fn hostile_kdf_parameters_are_refused() {
        let hostile = Kdf { alg: KdfAlg::Argon2id, m: u32::MAX, t: 3, p: 1 };
        assert!(hostile.derive(b"p", b"saltsalt").is_err());
    }

    #[test]
    fn legacy_pbkdf2_matches_known_vector() {
        // Independently computed with Node's crypto.pbkdf2Sync.
        let key = legacy_pbkdf2(b"daftar-test", b"0123456789abcdef");
        let hex: String = key.as_bytes().iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(hex, "14bdd4818ebe9042db0995e2bffcc44de2583b686225a071130aa34628adf444");
    }

    #[test]
    fn base32_round_trip_and_rfc_vector() {
        assert_eq!(base32_encode(b"foobar"), "MZXW6YTBOI");
        assert_eq!(base32_decode("MZXW6YTBOI").unwrap(), b"foobar");
        assert!(base32_decode("not-valid-1").is_err());
    }

    #[test]
    fn generated_passwords_are_strong_and_unique() {
        let first = generate_password(20);
        assert_eq!(first.len(), 20);
        assert_ne!(first, generate_password(20));
        assert!(first.chars().any(|c| c.is_ascii_lowercase()));
        assert!(first.chars().any(|c| c.is_ascii_uppercase()));
        assert!(first.chars().any(|c| c.is_ascii_digit()));
        assert!(first.chars().any(|c| !c.is_ascii_alphanumeric()));
        assert_eq!(generate_password(3).len(), 12, "too-short requests are raised");
        assert!(!generate_password(64).contains(['0', 'O', 'l', '1', 'I']));
    }

    #[test]
    fn recovery_code_normalizes() {
        let code = new_recovery_code();
        assert_eq!(normalize_recovery_code(&code).len(), 32);
        assert_eq!(normalize_recovery_code("ab-cd ef"), "ABCDEF");
    }

    #[test]
    fn totp_matches_rfc6238_vectors() {
        let secret = b"12345678901234567890";
        assert_eq!(totp(secret, 59), "287082");
        assert_eq!(totp(secret, 1111111109), "081804");
        assert_eq!(totp(secret, 1234567890), "005924");
    }

    #[test]
    fn totp_accepts_only_nearby_steps() {
        let secret = b"12345678901234567890";
        let code = totp(secret, 1000);
        assert!(totp_verify(secret, &code, 1000));
        assert!(totp_verify(secret, &code, 1030));
        assert!(!totp_verify(secret, &code, 1200));
        assert!(!totp_verify(secret, "12345", 1000));
    }
}
