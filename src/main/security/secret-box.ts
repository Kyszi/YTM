/**
 * OS-keychain encryption (Windows DPAPI through Electron's safeStorage), behind an interface so tests can fake it.
 * Uses the ASYNC safeStorage API: the synchronous one is deprecated in Electron 45 and scheduled for removal.
 * Data written by the old synchronous `encryptString` decrypts fine with `decryptStringAsync`.
 */
export interface SecretBox {
  isAvailable(): Promise<boolean>
  encrypt(plain: string): Promise<Buffer>
  /** Rejects when the value cannot be decrypted (other Windows user, other machine, corrupted). */
  decrypt(encrypted: Buffer): Promise<string>
}

export interface AsyncSafeStorage {
  isAsyncEncryptionAvailable(): Promise<boolean>
  encryptStringAsync(plain: string): Promise<Buffer>
  decryptStringAsync(encrypted: Buffer): Promise<{ result: string; shouldReEncrypt?: boolean }>
}

/** `shouldReEncrypt` (key rotation) needs no action here: values are re-encrypted whenever they are next written. */
export function electronSecretBox(storage: AsyncSafeStorage): SecretBox {
  return {
    isAvailable: () => storage.isAsyncEncryptionAvailable(),
    encrypt: (plain) => storage.encryptStringAsync(plain),
    decrypt: async (encrypted) => (await storage.decryptStringAsync(encrypted)).result
  }
}
