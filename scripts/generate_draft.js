// npm run prompt <Folder>          write active/<Folder>/prompt.md for a chat that
//                                   already holds your profile as project knowledge
//                                   (claude.ai project, Claude Code): task, frontmatter,
//                                   vacancy, research -- rules and CV by reference
// npm run prompt <Folder> --full   self-contained: style rules, profile and CV inlined
// npm run draft <Folder>           call the API (always the full prompt)
//
// The draft is a starting point, never the letter: review and rewrite it
// against STYLEGUIDE.md before `npm run build`.

const fs = require('fs');
const path = require('path');
const P = require('../lib/profile.js');
const { cvAsText, cvSourcePath, styleRules, splitFrontmatter, field } = require('./letter-context.js');

const ACTIVE_DIR = P.workPath('active');
const MODEL = process.env.DRAFT_MODEL || 'claude-sonnet-5-5';

const args = process.argv.slice(2);
const isApiMode = args.includes('--api');
const isFull = isApiMode || args.includes('--full');
const targetSlug = args.find((arg) => !arg.startsWith('--'));

if (!targetSlug) {
  console.error('Usage: npm run draft <Folder>  OR  npm run prompt <Folder>');
  process.exit(1);
}

const targetDir = path.join(ACTIVE_DIR, targetSlug);
const vacancyPath = path.join(targetDir, 'vacancy.md');
const letterInputPath = path.join(targetDir, 'letter-input.md');

if (!fs.existsSync(vacancyPath) || !fs.existsSync(letterInputPath)) {
  console.error(`Missing vacancy.md or letter-input.md in active/${targetSlug}`);
  process.exit(1);
}

const vacancy = fs.readFileSync(vacancyPath, 'utf8');
const letterData = fs.readFileSync(letterInputPath, 'utf8');
const [fm] = splitFrontmatter(letterData);
const cvVariant = field(fm, 'cv_variant') || (P.profile().cv || {}).default_variant;
const language = field(fm, 'language') || P.profile().language || 'en';

const cv = cvAsText(cvVariant);
if (!cv) console.warn(`Warning: CV variant '${cvVariant}' not found in the profile.`);

const langName = language === 'nl' ? 'Dutch' : language === 'en' ? 'English' : `the language "${language}"`;

const fullPrompt = () => `You are drafting a tailored cover letter for one job application, in ${langName}.

These are my rules for writing letters: my style guide and my profile (identity, evidence, claim limits, lessons learned). They are the standard the letter is held to.

<rules>
${styleRules()}
</rules>

The CV variant I am sending with this letter:

<my_cv>
${cv || '(not found)'}
</my_cv>

The vacancy:

<vacancy>
${vacancy}
</vacancy>

Task:
- Draft the letter body (~250 words). Follow the rules above exactly.
- Be specific to this organisation: show that I know their work.
- Use only claims supported by the profile and CV; never invent experience.
- The template adds the salutation above and the closing and my name below, from the frontmatter. Output ONLY the paragraphs in between.
`;


// Scorer bookkeeping in vacancy.md says nothing to a letter writer.
const VACANCY_NOISE = /^(score|score_reason|source|platform|found_at|status|distance_km|deadline_iso|apply_link)\s*:.*$\n?/gm;
function leanVacancy(text) {
  const [vfm, body] = splitFrontmatter(text);
  return `---\n${vfm.replace(VACANCY_NOISE, '').trim()}\n---\n\n${body.trim()}`;
}

const leanPrompt = () => {
  const cvFile = cvSourcePath(cvVariant);
  const refs = [
    ['STYLEGUIDE.md', 'how the letter must read: language, length, structure, email_lead'],
    ['PROFILE.md', 'identity, evidence and claim limits'],
    ['warehouse.md', 'source material: projects, numbers, stories'],
  ]
    .filter(([f]) => P.readProfileFile(f))
    .map(([f, what]) => `- \`${P.rel(P.profilePath(f))}\`: ${what}`);
  if (cvFile) refs.push(`- \`${P.rel(cvFile)}\`: the CV sent with this letter`);
  const research = fs.existsSync(path.join(targetDir, 'research.md'))
    ? `\n<research>\n${fs.readFileSync(path.join(targetDir, 'research.md'), 'utf8').trim()}\n</research>\n` : '';

  return `Let's write a cover letter for this vacancy, in ${langName}, that connects my experience to the role in an honest way. My profile, style guide, source material and CV are in your project knowledge:
${refs.join('\n')}

<letter_input>
---
${fm.trim()}
---
</letter_input>

<vacancy>
${leanVacancy(vacancy)}
</vacancy>
${research}
Work in three steps, as you would in conversation:
1. First think out loud: what is the one central idea or link that carries this letter, and which side of me leads for this role (content, image or systems)? Look in the research for a concrete detail neither of us would think of at first.
2. Then write the letter around that idea (~250 words, body only, no salutation or closing). Use the style guide as a check afterwards, not as a recipe.
3. Close with short remarks: the email_lead as a hook about their work (not about me), anything in the frontmatter to change, and what to attach or ask in the interview.
`;
};

const promptText = isFull ? fullPrompt() : leanPrompt();

if (!isApiMode) {
  const promptPath = path.join(targetDir, 'prompt.md');
  fs.writeFileSync(promptPath, promptText, 'utf8');
  const lines = promptText.split('\n').length;
  console.log(`\n✅ Prompt written to active/${targetSlug}/prompt.md (${isFull ? 'full' : 'lean'}, ${lines} lines) — paste it into a chat.`);
  if (!isFull) console.log('   Rules and CV are referenced, not inlined. Chat without your project knowledge? Add --full.');
  process.exit(0);
}

require('dotenv').config({ path: path.join(P.ROOT, '.env') });
if (!process.env.ANTHROPIC_API_KEY) {
  console.error('ANTHROPIC_API_KEY is missing in .env');
  process.exit(1);
}

const Anthropic = require('@anthropic-ai/sdk');
const anthropic = new Anthropic();

(async () => {
  console.log(`Drafting for ${targetSlug} with ${MODEL}...`);
  try {
    const msg = await anthropic.messages.create({
      model: MODEL,
      max_tokens: 4000,
      messages: [{ role: 'user', content: promptText }],
    });
    const draft = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
    const [front] = splitFrontmatter(letterData);
    fs.writeFileSync(letterInputPath, `---\n${front}\n---\n\n${draft}\n`, 'utf8');
    console.log(`\n✅ Draft written to active/${targetSlug}/letter-input.md`);
    console.log('   Review and rewrite it before building.\n');
  } catch (error) {
    console.error('API error:', error.message);
    process.exit(1);
  }
})();
