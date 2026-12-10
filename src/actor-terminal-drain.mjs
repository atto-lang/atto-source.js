// Host-side terminal drain reducer. Caller authenticates events and serializes access.
// Confirmation certifies this protocol, not physical allocator release.
export class ActorTerminalDrainGate {
  #phase = 0;
  get phase() { return this.#phase; }
  get refundable() { return this.#phase === 4; }
  apply(event) {
    switch (this.#phase) {
      case 0: if (event === 0) { this.#phase = 1; return true; } break;
      case 1:
        if (event === 1) { this.#phase = 2; return true; }
        if (event === 2) { this.#phase = 5; return true; }
        break;
      case 2: if (event === 3) { this.#phase = 3; return true; } break;
      case 3:
        if (event === 4) { this.#phase = 4; return true; }
        if (event === 5) { this.#phase = 5; return true; }
        break;
    }
    return false;
  }
}
