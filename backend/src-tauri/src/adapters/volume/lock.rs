//! Password protection for backup files. The password itself is never stored. scrypt, a slow
//! password hash, turns it into the key that locks a random private key. A schedule keeps only
//! that locked key and the public key, so it can make backups but cannot open them.
use super::{copy_chunks, Job, IO};
use crate::domain::{Result, CANCELLED};
use age::{
    pq,
    secrecy::{ExposeSecret, SecretString},
};
use serde::{Deserialize, Serialize};
use std::{
    fs::File,
    io::{BufReader, Read, Seek, Write},
};

pub(super) const MAGIC: &[u8] = b"StackLab locked volume v1\n";
const MOST: usize = 16 * 1024;
pub(super) const WRONG: &str =
    "Wrong password or damaged backup. Check the password and free disk space.";

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Lock {
    public: String,
    /// The private key, locked with the password.
    key: Vec<u8>,
}
impl Lock {
    pub fn new(password: SecretString) -> Result<Self> {
        let private = pq::Identity::generate();
        let mut key = vec![];
        let mut out = age::Encryptor::with_user_passphrase(password)
            .wrap_output(&mut key)
            .map_err(|_| IO)?;
        out.write_all(private.to_string().expose_secret().as_bytes())
            .and_then(|_| out.finish())
            .map_err(|_| IO)?;
        Ok(Self {
            public: private.to_public().to_string(),
            key,
        })
    }

    #[cfg(test)]
    pub(super) fn key(&self) -> &[u8] {
        &self.key
    }

    /// Encrypts `plain` into `out`.
    pub(super) fn seal(&self, plain: &mut File, out: &mut File, job: &Job) -> Result<()> {
        let public: pq::Recipient = self.public.parse().map_err(|_| IO)?;
        plain.rewind().map_err(|_| IO)?;
        out.write_all(MAGIC)
            .and_then(|_| out.write_all(&(self.key.len() as u32).to_be_bytes()))
            .and_then(|_| out.write_all(&self.key))
            .map_err(|_| IO)?;
        let mut sealed = age::Encryptor::with_recipients(std::iter::once(&public as _))
            .map_err(|_| IO)?
            .wrap_output(&mut *out)
            .map_err(|_| IO)?;
        copy_chunks(plain, &mut sealed, job)?;
        sealed
            .finish()
            .and_then(|file| file.sync_all())
            .map_err(|_| IO.into())
    }
}

/// Copies a backup into `out`, decrypted when it has a password.
pub(super) fn open(
    mut file: File,
    out: &mut File,
    password: Option<SecretString>,
    job: &Job,
) -> Result<()> {
    let mut start = vec![];
    Read::by_ref(&mut file)
        .take(MAGIC.len() as u64)
        .read_to_end(&mut start)
        .map_err(|_| IO)?;
    if start != MAGIC {
        file.rewind().map_err(|_| IO)?;
        return copy_chunks(file, out, job);
    }
    let password = password.ok_or("This backup has a password. Enter it to continue.")?;
    let mut length = [0; 4];
    file.read_exact(&mut length).map_err(|_| WRONG)?;
    let length = u32::from_be_bytes(length) as usize;
    if length > MOST {
        return Err(WRONG.into());
    }
    let mut key = vec![0; length];
    file.read_exact(&mut key).map_err(|_| WRONG)?;
    let mut hashed = age::scrypt::Identity::new(password);
    hashed.set_max_work_factor(20);
    let mut private = String::new();
    age::Decryptor::new(&key[..])
        .map_err(|_| WRONG)?
        .decrypt(std::iter::once(&hashed as _))
        .map_err(|_| WRONG)?
        .take(MOST as u64)
        .read_to_string(&mut private)
        .map_err(|_| WRONG)?;
    let private = SecretString::from(private);
    let private: pq::Identity = private.expose_secret().parse().map_err(|_| WRONG)?;
    let input = age::Decryptor::new(BufReader::new(file))
        .map_err(|_| WRONG)?
        .decrypt(std::iter::once(&private as _))
        .map_err(|_| WRONG)?;
    copy_chunks(input, out, job).map_err(|error| {
        if error == CANCELLED {
            error
        } else {
            WRONG.into()
        }
    })
}
