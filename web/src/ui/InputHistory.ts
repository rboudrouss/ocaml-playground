export class InputHistory {
  private at: number;
  private draft = "";

  constructor(readonly entries: string[], private max: number) {
    this.at = entries.length;
  }

  add(input: string) {
    const { entries } = this;
    const isNew = input.trim() !== "" && entries[entries.length - 1] !== input;
    if (isNew) {
      entries.push(input);
      entries.splice(0, entries.length - this.max);
    }
    this.draft = "";
    this.leave();
    return isNew;
  }

  leave() {
    this.at = this.entries.length;
  }

  browse(step: 1 | -1, input: string): string | null {
    const { entries } = this;
    const to = this.at + step;
    if (to < 0 || to > entries.length) return null;
    if (this.at === entries.length) this.draft = input;
    this.at = to;
    return to === entries.length ? this.draft : entries[to];
  }
}
