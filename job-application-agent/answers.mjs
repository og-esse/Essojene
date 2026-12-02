import { hasAiInstructions } from './jobs.mjs';

export const answerKeys = [
  'countryOfResidence', 'currentLocation', 'relocationDestination', 'ukRightToWork',
  'ukVisaSponsorship', 'citizenship', 'salaryExpectations', 'workArrangements',
];

export function answerValue(key, value) {
  if (!answerKeys.includes(key)) throw new Error(`Choose one of: ${answerKeys.join(', ')}.`);
  const answer = value.trim();
  if (!answer || hasAiInstructions(answer)) throw new Error('Provide a valid recurring answer.');
  if (['ukRightToWork', 'ukVisaSponsorship'].includes(key)) {
    if (!/^(yes|no)$/i.test(answer)) throw new Error('Use Yes or No for this answer.');
    return answer[0].toUpperCase() + answer.slice(1).toLowerCase();
  }
  return answer;
}

export function questionLabel(text) {
  if (!text || hasAiInstructions(text)) return '';
  return text.replace(/\s+/g, ' ').trim();
}

export function answerQuestion(question, profile, employer = '') {
  const label = questionLabel(question.label);
  if (!label || question.fields?.length !== 1) return undefined;
  const text = label.toLowerCase();
  if (/\b(?:declare|certify|consent|attest|acknowledge|agree|proof|evidence|document|upload)\b/.test(text)) return undefined;
  const field = question.fields[0];
  if (!/^[\w-]+$/.test(field.name ?? '')) return undefined;
  const specific = profile.employerAnswers?.find(item => item.employer.toLowerCase() === employer.toLowerCase() && item.question === label);
  let key;
  if (specific) key = 'employerAnswer';
  else if (/^(?:do|will) you (?:now |currently )?(?:require|need) (?:\w+ )?visa sponsorship(?: to work(?: at .+?)? in (?:the )?(?:uk|united kingdom))?[?.:*\s]*$/.test(text)) key = 'ukVisaSponsorship';
  else if (/^(?:(?:do you have (?:the |full )?right to work)|(?:are you (?:legally )?(?:authorised|authorized|eligible) to work)) in (?:the )?(?:uk|united kingdom)\b/.test(text)) key = 'ukRightToWork';
  else if (/^(?:(?:what|which) (?:is your )?(?:current )?country (?:of residence|do you (?:currently )?(?:reside|live) in|are you (?:currently )?based in)|country of residence)[?.:*\s]*$/.test(text)) key = 'countryOfResidence';
  else if (/^(?:where are you (?:currently )?(?:based|located)|what is your current (?:city|location)|(?:what|which) city are you (?:currently )?based in|current city)[?.:*\s]*$/.test(text)) key = 'currentLocation';
  else if (/^(?:what are your (?:current )?salary expectations|salary expectations)\b/.test(text)) key = 'salaryExpectations';
  else if (/^(?:where are you relocating to|what is your relocation destination)[?.:*\s]*$/.test(text)) key = 'relocationDestination';
  else if (/^(?:what working arrangements are you open to|what are your preferred working arrangements)[?.:*\s]*$/.test(text)) key = 'workArrangements';
  let value = specific?.value ?? profile[key];
  if (!value || hasAiInstructions(value)) return undefined;
  if (Array.isArray(field.values) && field.values.length) {
    const choice = field.values.find(option => questionLabel(option.label ?? option.name).toLowerCase() === value.toLowerCase());
    if (!choice) return undefined;
    value = questionLabel(choice.label ?? choice.name);
  } else if (!['input_text', 'textarea'].includes(field.type) ||
      (key === 'salaryExpectations' && /\b(?:numeric|number only|digits|enter an amount)\b/.test(text))) {
    return undefined;
  }
  return { label, field: field.name, value, key };
}
