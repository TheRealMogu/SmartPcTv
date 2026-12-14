// Interfaccia unica verso il sistema operativo. Il resto del programma non conosce
// ydotool, wpctl, systemctl, osascript o PowerShell: parla solo con Platform.

/** Tacche di rotellina al massimo per un solo comando, per asse: oltre è un errore o un abuso, non un gesto. */
export const MAX_SCROLL = 50;
/** Limita una tacca a ±MAX_SCROLL; i valori non numerici valgono 0. */
export const clampScroll = (v: number): number => (Number.isFinite(v) ? Math.max(-MAX_SCROLL, Math.min(MAX_SCROLL, v)) : 0);

export type Button = "left" | "right";
export type PowerAction = "suspend" | "poweroff";

export type VolumeState = {
  percent: number;
  muted: boolean;
};

export interface Sink {
  id: number;
  name: string;
  default: boolean;
}

/** Mouse virtuale: il cursore è quello vero del sistema. */
export interface PointerInput {
  move(dx: number, dy: number): void;
  down(b?: Button): void;
  up(b?: Button): void;
  click(b?: Button): Promise<void>;
  doubleClick(): Promise<void>;
  /** Tacche della rotellina, anche frazionarie. dy > 0 = la pagina scorre verso il basso. */
  scroll(dx: number, dy: number): void;
  close(): void;
}

export interface VolumeControl {
  get(): Promise<VolumeState>;
  /** Cambia a passi (percentuale), mai oltre il 100%. */
  step(deltaPercent: number): Promise<VolumeState>;
}

export interface AudioOutputs {
  list(): Promise<Sink[]>;
  /** Vero solo se `id` è una delle uscite elencate. */
  setDefault(id: number): Promise<boolean>;
}

export interface PowerControl {
  /** "yes", "challenge", "no" o "na". Solo lettura. */
  can(action: PowerAction): Promise<string>;
  /** Esegue subito; gli errori si registrano e non si propagano. */
  run(action: PowerAction): void;
}

export interface Platform {
  readonly id: "linux" | "win32" | "darwin";
  /** Cartella dati (mai il profilo personale di Chrome). */
  dataDir(): string;
  /** Eseguibile di Chrome. */
  chromeBin(): string;
  createPointer(): PointerInput;
  volume: VolumeControl;
  /** null se il sistema non sa elencare o cambiare le uscite: la voce sparisce dall'interfaccia. */
  audio: AudioOutputs | null;
  power: PowerControl;
}

/** Esecuzione di un comando esterno, iniettabile nelle prove. */
export type Run = (file: string, args: string[], opts?: { timeout?: number }) => Promise<{ stdout: string }>;
