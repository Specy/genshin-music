import { startSongFileWorker, type SongFileWorkerScope } from './songFileWorkerService';

startSongFileWorker(self as unknown as SongFileWorkerScope);
