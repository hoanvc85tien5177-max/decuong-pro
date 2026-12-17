import fs from 'node:fs/promises';
import path from 'node:path';

const DEFAULT_SAMPLE_FILES = [
  {
    filePath: 'c:/Users/Admin/Desktop/Đề Cương Ôn Tập HK1 – Tin Học 11 (2026–2027).html',
    price: 19000,
    originalPrice: 39000,
    previewLimit: 5,
    badge: 'Bán chạy • Đầy đủ 3 phần + SQL',
    featured: true,
    unlockCodes: ['TET2027'],
    views: 164,
    unlocks: 42
  },
  {
    filePath: 'c:/Users/Admin/Desktop/Khảo Bài Tiếng Anh 11 – Unit 5_ Global Warming.html',
    price: 0,
    originalPrice: 19000,
    previewLimit: 5,
    badge: 'Miễn phí 0đ • Đề Mồi Tặng Tết',
    featured: false,
    unlockCodes: [],
    views: 238,
    unlocks: 109
  }
];

export async function seedInitialDecksIfEmpty(store, sampleList = DEFAULT_SAMPLE_FILES) {
  const existing = await store.listAdminDecks();
  if (existing.length > 0) {
    return { seeded: 0 };
  }

  let seeded = 0;
  for (const item of sampleList) {
    try {
      const htmlContent = await fs.readFile(item.filePath, 'utf8');
      await store.createDeck({
        filename: path.basename(item.filePath),
        htmlContent,
        price: item.price,
        originalPrice: item.originalPrice,
        previewLimit: item.previewLimit,
        badge: item.badge,
        featured: item.featured,
        unlockCodes: item.unlockCodes,
        views: item.views,
        unlocks: item.unlocks
      });
      seeded++;
    } catch {
      // Skip silently if a desktop sample file was moved
    }
  }

  return { seeded };
}
