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

/** Processi del sistema (riconoscimento del Chrome di Salotto senza dipendere da /proc). */
export interface Processes {
  /** Il profilo di Chrome ha un `SingletonLock` (collegamento `<computer>-<pid>`) che dice chi lo usa: Linux e macOS sì, Windows no. */
  readonly profileLockHasPid: boolean;
  /**
   * Riga di comando di un processo. Su Linux il contenuto grezzo di /proc/<pid>/cmdline (argomenti separati da NUL);
   * altrove la riga come la dà il sistema (argomenti separati da spazi). null se non leggibile.
   */
  commandLine(pid: number): Promise<string | null>;
  /** Vero se il processo esiste ma è uno zombi (solo Linux lo sa dire; altrove false). */
  isZombie(pid: number): Promise<boolean>;
  /**
   * Processi principali di Chrome (non i figli `--type=`) la cui riga di comando contiene `--user-data-dir`.
   * Serve dove il profilo non ha un `SingletonLock` leggibile (Windows). Lista vuota se non si sa.
   */
  chromeProcesses(): Promise<Array<{ pid: number; commandLine: string }>>;
}

/** Rete: nome dell'interfaccia con la rotta predefinita (verso la rete di casa), se il sistema lo dice. */
export interface Routes {
  /** Sincrono: lo legge la pagina TV a ogni stato. Fuori da Linux è un valore aggiornato in sottofondo. */
  defaultInterface(): string | null;
  /** Interfaccia virtuale (VPN, macchine virtuali, container, AirDrop…): mai usata per il QR. */
  isVirtual(name: string): boolean;
}

/** Strumenti per l'aggiornamento dall'app: percorsi stabili, mai quelli di fnm o di una cartella temporanea. */
export interface Tools {
  git: string;
  node: string;
  /** Script JavaScript di npm (si esegue con `node`), oppure l'eseguibile npm su Linux. */
  npm: string;
  /** PATH minimo per i comandi lanciati dall'aggiornamento. */
  path: string;
  /** Variabili d'ambiente da conservare oltre a quelle comuni. */
  keepEnv: string[];
  /** Avvisi da mostrare (es. Node sotto fnm sostituito da quello di sistema). */
  warnings: string[];
}

/** Il servizio che tiene acceso Salotto (systemd utente, launchd, Utilità di pianificazione). */
export interface ServiceControl {
  /** Nome del servizio in cui gira questo processo, o null se è stato avviato a mano. */
  current(): string | null;
  /** Comando di sola lettura che fallisce se il servizio non esiste; null = nessun controllo possibile. */
  checkCommand(unit: string): { bin: string; args: string[] } | null;
  /**
   * Come si riavvia: un comando (che di solito termina anche questo processo), oppure l'uscita con un codice
   * che il supervisore riconosce e dopo cui riparte.
   */
  restart(unit: string): { bin: string; args: string[] } | { exitCode: number };
}

export interface Platform {
  readonly id: "linux" | "win32" | "darwin";
  /** Cartella dati (mai il profilo personale di Chrome). */
  dataDir(): string;
  /** Eseguibile di Chrome. */
  chromeBin(): string;
  /** Argomenti di Chrome propri del sistema (oltre a quelli comuni). */
  chromeArgs: readonly string[];
  createPointer(): PointerInput;
  volume: VolumeControl;
  /** null se il sistema non sa elencare o cambiare le uscite: la voce sparisce dall'interfaccia. */
  audio: AudioOutputs | null;
  power: PowerControl;
  processes: Processes;
  routes: Routes;
  tools(): Tools;
  service: ServiceControl;
}

/** Esecuzione di un comando esterno, iniettabile nelle prove. */
export type Run = (file: string, args: string[], opts?: { timeout?: number }) => Promise<{ stdout: string }>;
