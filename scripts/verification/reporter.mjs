import path from 'node:path';

/** Retain counts only. Test output and stack traces stay in the terminal. */
export default async function * reporter(source) {
  const files = [];
  let result;
  for await (const { type, data } of source) {
    if (type !== 'test:summary') continue;
    const { passed, failed, cancelled, skipped, todo, tests } = data.counts;
    const counts = { passed, failed, cancelled, skipped, todo, tests };
    if (data.file) {
      const file = path.relative(process.cwd(), data.file).split(path.sep).join('/');
      files.push({ file, ...counts });
    } else result = { success: data.success, ...counts };
  }
  yield JSON.stringify({ files: files.sort((a, b) => a.file.localeCompare(b.file)), result });
}
