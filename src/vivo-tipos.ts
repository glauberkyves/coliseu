// O que a janela principal manda para a janela flutuante do modo ao vivo.

export type FaseVivo = "ouvindo" | "entendendo" | "enviado" | "trabalhando" | "esperando" | "falando";

export interface UiVivo {
  tema: string;
  /** Nome do terminal (e do grupo). */
  terminal: string;
  fase: FaseVivo;
  /** Começo da fase atual (ms), para o "Claude trabalhando · 14 s". */
  desde: number;
  pausado: boolean;
  /** Passos do Claude no turno (ver vivo.rs `passos`). */
  passos: string[];
  pensando: boolean;
  /** Última fala transcrita. */
  voce: string | null;
  /** Texto sendo lido em voz alta. */
  falando: string | null;
  /** Motivo do "aguardando você". */
  espera: string | null;
  erro: string | null;
  /** Visão ligada: o que o Claude vê ("Janela em foco", "Tela 1920 × 1080"…). */
  visao: string | null;
  /** O que aconteceu com o print da última fala ("print enviado", "tela igual"…). */
  print: string | null;
}
