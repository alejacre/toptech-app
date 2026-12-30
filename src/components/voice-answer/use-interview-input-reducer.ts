export type Mode = 'idle' | 'recording' | 'transcribing' | 'speaking';

export interface State {
  mode: Mode;
  transcript: string;
  recordingTime: number;
  textResponse: string;
  error: string | null;
}

export type Action =
  | { type: 'START_RECORDING' }
  | { type: 'STOP_RECORDING' }
  | { type: 'START_TRANSCRIBING' }
  | { type: 'START_SPEAKING' }
  | { type: 'STOP_SPEAKING' }
  | { type: 'TICK' }
  | { type: 'SET_TRANSCRIPT'; text: string }
  | { type: 'SET_TEXT'; text: string }
  | { type: 'SET_ERROR'; error: string | null }
  | { type: 'RESET' };

export const initialState: State = {
  mode: 'idle',
  transcript: '',
  recordingTime: 0,
  textResponse: '',
  error: null,
};

export function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'START_RECORDING':
      return {
        ...state,
        mode: 'recording',
        transcript: '',
        recordingTime: 0,
        error: null,
      };

    case 'STOP_RECORDING':
      return {
        ...state,
        mode: 'idle',
      };

    case 'START_TRANSCRIBING':
      // Transcription only follows recording; never from idle/speaking.
      return state.mode === 'recording' ? { ...state, mode: 'transcribing' } : state;

    case 'START_SPEAKING':
      // Only enter speaking from idle; never interrupt an active recording.
      return state.mode === 'idle' ? { ...state, mode: 'speaking' } : state;

    case 'STOP_SPEAKING':
      return state.mode === 'speaking' ? { ...state, mode: 'idle' } : state;

    case 'TICK':
      return {
        ...state,
        recordingTime: state.recordingTime + 1,
      };

    case 'SET_TRANSCRIPT':
      return {
        ...state,
        transcript: action.text,
      };

    case 'SET_TEXT':
      return {
        ...state,
        textResponse: action.text,
        error: null,
      };

    case 'SET_ERROR':
      return {
        ...state,
        error: action.error,
      };

    case 'RESET':
      return initialState;

    default:
      return state;
  }
}
