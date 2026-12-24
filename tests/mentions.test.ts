// Tag di persone nei testi: funzioni pure, nessun database.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mentionIds, newMentionIds, splitMentions } from "../src/lib/mentions";

const people = [
  { id: "a", name: "Anna" },
  { id: "am", name: "Anna Maria Rossi" },
  { id: "n", name: "Nicolò D'Amico" },
];

describe("tag nei testi", () => {
  it("trova i nomi interi, senza badare alle maiuscole, una volta sola", () => {
    assert.deepEqual(mentionIds("ciao @Nicolò D'Amico, e @nicolò d'amico!", people), ["n"]);
  });
  it("vince il nome più lungo", () => {
    assert.deepEqual(mentionIds("@Anna Maria Rossi", people), ["am"]);
    assert.deepEqual(mentionIds("@Anna arriva", people), ["a"]);
  });
  it("ignora email, nomi senza @ e nomi che continuano", () => {
    assert.deepEqual(mentionIds("info@Anna Anna @Annalisa @", people), []);
    assert.deepEqual(mentionIds(null, people), []);
  });
  it("le parti ricompongono il testo", () => {
    const text = "a @Anna b @boh c @Anna";
    assert.equal(splitMentions(text, people).map((p) => p.text).join(""), text);
  });
  it("newMentionIds: solo chi non era già taggato", () => {
    assert.deepEqual(newMentionIds("@Anna @Nicolò D'Amico", "@Anna", people), ["n"]);
  });
});
