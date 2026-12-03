import type { MapName } from '../types';

export const MAP_BANNERS: Record<MapName, string> = {
  Bermuda: '/src/assets/images/map_bermuda_1795933602110.jpg',
  Purgatory: '/src/assets/images/map_purgatory_1795933602764.jpg',
  Kalahari: '/src/assets/images/map_kalahari_1795933603198.jpg',
  Alpine: '/src/assets/images/map_alpine_1795933603532.jpg',
};

export const HERO_ARENA_BANNER = '/src/assets/images/arena_hero_banner_1795933603202.jpg';

export function formatCurrency(amount: number): string {
  return `₹${amount.toLocaleString('en-IN')}`;
}

export function formatMatchDateTime(iso: string): string {
  if (!iso) return 'Just now';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'TBA';
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function formatCountdown(iso: string, nowMs: number): string {
  const target = new Date(iso).getTime();
  if (Number.isNaN(target)) return '--:--';
  const diff = target - nowMs;
  if (diff <= 0) return 'Starting Soon';
  const totalSeconds = Math.floor(diff / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (days > 0) {
    return `${days}d ${pad(hours)}h ${pad(mins)}m`;
  }
  return `${pad(hours)}:${pad(mins)}:${pad(secs)}`;
}

export async function readImageAsDataUrl(file: File): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    throw new Error('Please upload a PNG, JPG, or WEBP image.');
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });

  return await new Promise<string>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 960;
      let width = img.width;
      let height = img.height;
      if (width > maxDim || height > maxDim) {
        if (width >= height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Failed to process image.'));
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);

      for (const quality of [0.75, 0.55, 0.4]) {
        const output = canvas.toDataURL('image/jpeg', quality);
        if (output.length <= 650_000) {
          resolve(output);
          return;
        }
      }
      reject(new Error('Image is too large. Please choose a smaller screenshot.'));
    };
    img.onerror = () => reject(new Error('Invalid image file.'));
    img.src = rawDataUrl;
  });
}

export function sanitizeExternalUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // ignore
  }
  return 'https://chat.whatsapp.com/LcIBq9iwqF0H7p5N9Rg8sr?s=cl&p=a&mlu=4&ilr=4&iam=2';
}
