// Tag di persone nei testi liberi (descrizione di un evento, nota di
// un'assenza): "@Nome Cognome", scritto così com'è nel testo. Non serve una
// tabella: chi è taggato si ricava dal testo e dall'elenco delle persone.

export type MentionPerson = { id: string; name: string };

export type MentionPart = { text: string; ids: string[] };

const WORD = /[\p{L}\p{N}_]/u;

// Divide il testo in parti: `ids` vuoto = testo normale, altrimenti è un tag
// (più id solo con due omonimi). Vince il nome più lungo, così "@Anna Maria"
// non viene letto come "@Anna"; l'@ di un indirizzo email non conta.
export function splitMentions(text: string, people: MentionPerson[]): MentionPart[] {
  const names = [...new Set(people.map((p) => p.name.trim()).filter(Boolean))].sort((a, b) => b.length - a.length);
  const parts: MentionPart[] = [];
  let plainFrom = 0;
  let at = text.indexOf("@");
  while (at !== -1) {
    const start = at;
    const name =
      start > 0 && WORD.test(text[start - 1])
        ? undefined
        : names.find((n) => {
            const end = start + 1 + n.length;
            return (
              text.slice(start + 1, end).toLocaleLowerCase("it") === n.toLocaleLowerCase("it") &&
              !(end < text.length && WORD.test(text[end]))
            );
          });
    if (name) {
      const end = start + 1 + name.length;
      if (start > plainFrom) parts.push({ text: text.slice(plainFrom, start), ids: [] });
      parts.push({
        text: text.slice(start, end),
        ids: people.filter((p) => p.name.trim() === name).map((p) => p.id),
      });
      plainFrom = end;
      at = text.indexOf("@", end);
    } else {
      at = text.indexOf("@", start + 1);
    }
  }
  if (plainFrom < text.length) parts.push({ text: text.slice(plainFrom), ids: [] });
  return parts;
}

export function mentionIds(text: string | null, people: MentionPerson[]) {
  return text ? [...new Set(splitMentions(text, people).flatMap((part) => part.ids))] : [];
}

// Chi è taggato nel testo nuovo e non lo era in quello di prima: salvare di
// nuovo un testo non rimanda gli avvisi.
export function newMentionIds(text: string | null, previous: string | null, people: MentionPerson[]) {
  const before = new Set(mentionIds(previous, people));
  return mentionIds(text, people).filter((id) => !before.has(id));
}
