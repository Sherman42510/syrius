export function normalizeMemoryText(value: string): string {
  return value.normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('fr')
    .replace(/[^a-z0-9 ]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

export function frenchInteger(value: string): number | null {
    const units = [
      'zero', 'un', 'deux', 'trois', 'quatre', 'cinq',
      'six', 'sept', 'huit', 'neuf', 'dix', 'onze',
      'douze', 'treize', 'quatorze', 'quinze', 'seize',
      'dix sept', 'dix huit', 'dix neuf',
    ];

    const tens = [
      '', '', 'vingt', 'trente', 'quarante',
      'cinquante', 'soixante',
    ];

    const under100 = (n: number): string => {
      if (n < 20) return units[n]!;

      if (n < 70) {
        const ten = tens[Math.floor(n / 10)]!;
        const unit = n % 10;
        return unit === 0 ? ten
          : unit === 1 ? ten + ' et un'
          : ten + ' ' + units[unit];
      }

      if (n < 80)
        return 'soixante ' +
          (n === 71 ? 'et onze' : units[n - 60]);

      if (n === 80) return 'quatre vingts';

      return 'quatre vingt ' + units[n - 80];
    };

    const under1000 = (n: number): string => {
      if (n < 100) return under100(n);

      const hundred = Math.floor(n / 100);
      const rest = n % 100;

      const head = hundred === 1
        ? 'cent'
        : units[hundred] + (rest === 0 ? ' cents' : ' cent');

      return rest === 0
        ? head
        : head + ' ' + under100(rest);
    };

    const text = normalizeMemoryText(value);

    if (/^\d+$/u.test(text)) {
      const n = Number(text);
      return Number.isSafeInteger(n) ? n : null;
    }

    const parts = text.split(' mille');

    if (parts.length > 2) return null;

    const parseSmall = (word: string): number | null => {
      for (let n = 0; n < 1000; n++) {
        if (under1000(n) === word) return n;
      }
      return null;
    };

    if (text === 'mille') return 1000;

    if (text.startsWith('mille ')) {
      const rest = parseSmall(text.slice(6));
      return rest !== null ? 1000 + rest : null;
    }

    if (parts.length === 2) {
      const high = parseSmall(parts[0]!.trim());
      const tail = parts[1]!.trim();
      const low = tail ? parseSmall(tail) : 0;

      return high !== null && high > 0 && low !== null
        ? high * 1000 + low
        : null;
    }

    return parseSmall(text);
  }


export function normalizeMemoryNumber(value: string): string | null {
  const text = normalizeMemoryText(value);

  if (!text) return null;

  // Ne jamais transformer un decimal ou un nombre signe en entier positif.
  if (/^\s*[+-]/u.test(value) ||
      /\d[.,]\d/u.test(value))
    return null;

  // Conserver les zeros initiaux.
  if (/^\d+$/u.test(value.trim()))
    return value.trim();

  if (/^\d{1,3}(?: \d{3})+$/u.test(text) &&
      /^[\d\s]+$/u.test(value.trim()))
    return text.replace(/ /gu, '');

  const digits: Record<string, string> = {
    zero: '0',
    un: '1',
    une: '1',
    deux: '2',
    trois: '3',
    quatre: '4',
    cinq: '5',
    six: '6',
    sept: '7',
    huit: '8',
    neuf: '9',
  };

  const words = text.split(' ');

  if (words.every((word) => /^\d$/u.test(word) ||
      Object.hasOwn(digits, word))) {
    return words.map((word) => digits[word] ?? word).join('');
  }

  const number = frenchInteger(text);

  return number === null ? null : String(number);
}

export function isNumericMemoryTopic(topic: string): boolean {
  const text = normalizeMemoryText(topic);

  return /^(?:(?:mon|ma|le|la) )?(?:nombre|chiffre|numero|suite de chiffres)(?: a retenir| a memoriser| prefere)?$/u.test(text);
}

export function normalizedMemoryValue(
  topic: string,
  fact: string,
): string {
  if (isNumericMemoryTopic(topic))
    return normalizeMemoryNumber(fact) ?? fact.trim();

  return fact.trim();
}

export function memoryTopicKey(topic: string): string {
  return normalizeMemoryText(topic);
}

export function memoryFactKey(
  topic: string,
  fact: string,
): string {
  if (isNumericMemoryTopic(topic)) {
    const number = normalizeMemoryNumber(fact);
    if (number !== null) return number;
  }

  let value = fact.normalize('NFC')
    .toLocaleLowerCase('fr')
    .replace(/\s+/gu, ' ')
    .trim();

  // Articles facultatifs pour les preferences simples.
  if (/^(?:fruit|legume|couleur|animal|plat|boisson) prefer(?:e|ee)$/u.test(
    memoryTopicKey(topic)
  )) {
    value = value.replace(/^(?:le |la |les |l['’])/u, '');
  }

  return value.normalize('NFD').replace(/\p{M}/gu, '');
}

export function equivalentMemory(
  a: { topic: string; fact: string },
  b: { topic: string; fact: string },
): boolean {
  return memoryTopicKey(a.topic) === memoryTopicKey(b.topic) &&
    memoryFactKey(a.topic, a.fact) ===
    memoryFactKey(b.topic, b.fact);
}
