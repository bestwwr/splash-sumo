/**
 * Passes the skill button on from where it is heard of at any moment (a finger, a message) to where it is looked at
 * now and then (once a frame, once a tick). A skill starts when the button goes down. So a tap that is already over at
 * the next look still has to show, and a second tap must not look like one long press.
 */
export class SkillButton {
  private isDown = false;
  /** Went down, and nobody has seen it yet. */
  private isNew = false;
  private wasSeenDown = false;

  set(isDown: boolean): void {
    if (isDown && !this.isDown) this.isNew = true;
    this.isDown = isDown;
  }

  /** Is it down? Every tap shows in exactly one look, or in more while the button is held. */
  look(): boolean {
    this.wasSeenDown = this.isNew ? !this.wasSeenDown : this.isDown;
    if (this.wasSeenDown) this.isNew = false;
    return this.wasSeenDown;
  }
}
