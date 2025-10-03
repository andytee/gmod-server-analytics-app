// Typed singleton wrapper for the scores DB Prisma client
import path from 'path';

// Build the runtime path to the generated client. We must avoid static `require()` calls
// at build time (Next.js webpack) because the generated client may not exist in the
// source tree at build time or when building on a different machine. Use eval('require')
// so webpack won't attempt to resolve the path.
const scoresClientPath = path.join(process.cwd(), 'prisma', 'generated', 'scores-client');

function loadScoresClient(): any {
  try {
    // Use eval to call require at runtime so bundlers don't attempt to resolve the path.
    // eslint-disable-next-line no-eval
    const req = eval('require');
    const mod = req(scoresClientPath);
    if (!mod || !mod.PrismaClient) throw new Error('Invalid generated scores client');
    return mod.PrismaClient;
  } catch (err) {
    // Provide a helpful error message if the generated client is missing
    throw new Error(
      `Could not load generated scores Prisma client at ${scoresClientPath}.\n` +
      `Run:\n  npx prisma generate --schema=prisma/scores.schema.prisma\n` +
      `from the project root, then rebuild. Original error: ${err}`
    );
  }
}

declare global {
  // eslint-disable-next-line no-var
  var prismaScores: any;
}

const ScoresPrismaClient: any = loadScoresClient();
export const prismaScores = global.prismaScores ?? new ScoresPrismaClient();
if (process.env.NODE_ENV !== 'production') global.prismaScores = prismaScores;
