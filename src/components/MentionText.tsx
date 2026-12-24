import { splitMentions, type MentionPerson } from "@/lib/mentions";

// Testo con le persone taggate (@Nome Cognome) in evidenza.
export function MentionText({ text, people }: { text: string; people: MentionPerson[] }) {
  return splitMentions(text, people).map((part, i) =>
    part.ids.length > 0 ? (
      <span key={i} className="rounded-sm bg-primary-soft px-1 font-medium text-primary-soft-foreground">
        {part.text}
      </span>
    ) : (
      part.text
    )
  );
}
