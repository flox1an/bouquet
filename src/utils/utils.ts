export const formatFileSize = (size: number) => {
  if (size < 1024) {
    return size + ' B';
  } else if (size < 1024 * 1024) {
    return (size / 1024).toFixed(1) + ' KB';
  } else if (size < 1024 * 1024 * 1024) {
    return (size / 1024 / 1024).toFixed(1) + ' MB';
  } else {
    return (size / 1024 / 1024 / 1024).toFixed(1) + ' GB';
  }
};


export const formatDate = (unixTimeStamp: number): string => {
  const ts = unixTimeStamp > 1711200000000 ? unixTimeStamp / 1000 : unixTimeStamp;
  if (ts == 0) return 'never';
  const date = new Date(ts * 1000);
  const uses24h = !new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).format(date).match(/am|pm/i);
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: !uses24h,
  }).format(date);
};

export const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

export function extractDomain(url: string): string | null {
  const regex = /^(https?:\/\/)([^/]+)/;
  const match = url.match(regex);
  return match ? match[2]?.toLocaleLowerCase() : null;
}
