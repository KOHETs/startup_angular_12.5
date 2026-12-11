import { Injectable } from '@angular/core';
import { LotteryPreview } from '../models/meetup.models';

@Injectable({
  providedIn: 'root',
})
export class LotteryService {
  /**
   * Deterministic hash from string
   */
  private stringToSeed(str: string): number {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      const char = str.charCodeAt(i);
      hash = (hash << 5) - hash + char;
      hash |= 0;
    }
    return hash >>> 0;
  }

  /**
   * Mulberry32 PRNG generator
   */
  private mulberry32(seed: number): () => number {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /**
   * Computes a canonical hash of (applicants, capacity, seed)
   */
  computePreviewHash(applicantUserIds: string[], capacity: number, seed: string): string {
    const sortedApplicants = [...applicantUserIds].sort().join(',');
    return `${seed.trim()}::cap=${capacity}::users=${sortedApplicants}`;
  }

  /**
   * Generates a deterministic preview given applicants, capacity, and seed string
   */
  generatePreview(applicantUserIds: string[], capacity: number, seed: string): LotteryPreview {
    const cleanSeed = seed.trim() || 'seed-default';
    const numericSeed = this.stringToSeed(cleanSeed);
    const rng = this.mulberry32(numericSeed);

    // Copy array
    const shuffled = [...applicantUserIds];

    // Fisher-Yates deterministic shuffle
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const temp = shuffled[i];
      shuffled[i] = shuffled[j];
      shuffled[j] = temp;
    }

    const winners = shuffled.slice(0, capacity);
    const waitlist = shuffled.slice(capacity);

    return {
      seed: cleanSeed,
      capacity,
      applicantUserIds: [...applicantUserIds],
      winners,
      waitlist,
      previewHash: this.computePreviewHash(applicantUserIds, capacity, cleanSeed),
      createdAt: new Date().toISOString(),
    };
  }

  /**
   * Checks if a preview is still valid against current conditions
   */
  isCurrentPreviewValid(
    preview: LotteryPreview | null,
    currentApplicants: string[],
    currentCapacity: number,
    currentSeed: string
  ): boolean {
    if (!preview) return false;
    const currentHash = this.computePreviewHash(currentApplicants, currentCapacity, currentSeed);
    return preview.previewHash === currentHash;
  }
}
