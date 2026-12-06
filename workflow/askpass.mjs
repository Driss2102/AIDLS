// Only Git receives this output; do not log or invoke this helper from the UI.
const username=/username/i.test(process.argv.slice(2).join(' '));
process.stdout.write(username?'x-access-token':process.env.AIDLS_PUSH_TOKEN??'');
