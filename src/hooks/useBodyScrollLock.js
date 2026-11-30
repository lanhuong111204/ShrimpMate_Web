import { useEffect } from 'react';

/**
 * Khóa cuộn body theo ref-count an toàn khi một hoặc nhiều modal mở đồng thời.
 */
export const useBodyScrollLock = (isLocked) => {
  useEffect(() => {
    if (!isLocked || typeof document === 'undefined') return undefined;

    const body = document.body;
    const currentCount = Number(body.dataset.scrollLockCount || 0);
    if (currentCount === 0) {
      body.dataset.prevOverflow = body.style.overflow || '';
      body.style.overflow = 'hidden';
    }
    body.dataset.scrollLockCount = String(currentCount + 1);

    return () => {
      const nextCount = Math.max(0, Number(body.dataset.scrollLockCount || 1) - 1);
      if (nextCount === 0) {
        body.style.overflow = body.dataset.prevOverflow ?? '';
        delete body.dataset.scrollLockCount;
        delete body.dataset.prevOverflow;
      } else {
        body.dataset.scrollLockCount = String(nextCount);
      }
    };
  }, [isLocked]);
};
