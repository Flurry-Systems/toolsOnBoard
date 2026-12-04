// The questions and statements of the agency's Employment Application
// (Paychex "Application for Employment" form, version 11/21), so new hires can
// fill it out online. Field names match the positions in applicationLayout.js,
// which writes each answer onto the matching blank of the printed form.
//
// Deliberately NOT on this form: SSN, date of birth, criminal history.

const YES_NO = ['Yes', 'No'];

// Every question is shown under a section heading, in this order.
const ABOUT = 'About you';
const AVAILABILITY = 'Work and availability';
const EDUCATION = 'Education';
const EXPERIENCE = 'Work experience';
const SKILLS = 'Skills and licenses';
const REFERENCES = 'References (optional)';
const DISCLOSURE = 'California public records disclosure';

const about = [
  { name: 'applicant_name', label: 'Applicant name (your full legal name)', type: 'text', required: true },
  { name: 'phone', label: 'Phone number', type: 'tel', required: true },
  { name: 'alt_phone', label: 'Other or cell phone number', type: 'tel' },
  { name: 'street', label: 'Street address, apartment or unit', type: 'text', required: true },
  { name: 'city', label: 'City', type: 'text', required: true },
  { name: 'state', label: 'State', type: 'text', required: true, maxLength: 30 },
  { name: 'zip', label: 'ZIP code', type: 'text', required: true, maxLength: 10 },
  { name: 'email', label: 'Email address', type: 'email' },
].map((f) => ({ ...f, section: ABOUT }));

const availability = [
  {
    name: 'minor_work_certificate',
    label: 'If you are under 18, can you provide the work certificate (work permit) you need when you start?',
    hint: 'Choose N/A if you are 18 or older.',
    type: 'choice',
    options: ['Yes', 'No', 'N/A'],
    required: true,
  },
  {
    name: 'employment_type',
    label: 'What type of work do you want?',
    type: 'choice',
    options: ['Full-time', 'Part-time', 'Seasonal'],
    required: true,
  },
  { name: 'seasonal_hours', label: 'If seasonal, which hours?', type: 'text' },
  { name: 'overtime', label: 'Are you willing to work overtime?', type: 'choice', options: YES_NO, required: true },
  { name: 'start_date', label: 'Date you can start work, if hired', type: 'date', required: true },
  {
    name: 'work_eligible',
    label: 'If hired, can you provide proof that you are legally eligible to work in the U.S.?',
    hint: 'Everyone hired fills out Form I-9 and shows identity and work documents within 3 business days of starting.',
    type: 'choice',
    options: YES_NO,
    required: true,
  },
  {
    name: 'applied_before',
    label: 'Have you applied to work here before?',
    type: 'choice',
    options: YES_NO,
    required: true,
  },
  { name: 'applied_before_details', label: 'If yes, when and where did you apply?', type: 'text' },
  { name: 'employed_before', label: 'Have you ever worked here before?', type: 'choice', options: YES_NO, required: true },
  {
    name: 'employed_before_details',
    label: 'If yes, your dates of employment, location, and why you left',
    type: 'textarea',
  },
  {
    name: 'other_commitments',
    label:
      'Do you have commitments to another employer that could affect working here (for example an employment, ' +
      'non-competition or non-solicitation agreement)?',
    type: 'choice',
    options: YES_NO,
    required: true,
  },
  {
    name: 'other_commitments_details',
    label: 'If yes, please explain',
    hint: 'Please also bring a copy of the agreement on your first day.',
    type: 'textarea',
  },
].map((f) => ({ ...f, section: AVAILABILITY }));

// Four rows, like the table on the paper form.
export const SCHOOLS = [
  { key: 'high_school', label: 'High school' },
  { key: 'college', label: 'College' },
  { key: 'graduate', label: 'Graduate / professional' },
  { key: 'trade', label: 'Trade or correspondence' },
];
const education = SCHOOLS.flatMap(({ key, label }) => [
  { name: `${key}_school`, label: `${label}: school name and location (city, state)`, type: 'text' },
  { name: `${key}_study`, label: `${label}: course of study or major`, type: 'text', maxLength: 60 },
  { name: `${key}_graduated`, label: `${label}: graduated or GED?`, type: 'choice', options: ['Y', 'N'] },
  { name: `${key}_years`, label: `${label}: years completed`, type: 'text', maxLength: 10 },
  { name: `${key}_honors`, label: `${label}: honors received`, type: 'text', maxLength: 100 },
]).map((f) => ({ ...f, section: EDUCATION }));

// Two employers, like the paper form. Most recent first.
const employer = (n) =>
  [
    { name: `emp${n}_name`, label: `Employer ${n}: name`, type: 'text' },
    { name: `emp${n}_address`, label: `Employer ${n}: address`, type: 'text' },
    { name: `emp${n}_business`, label: `Employer ${n}: type of business`, type: 'text' },
    { name: `emp${n}_phone`, label: `Employer ${n}: phone`, type: 'tel' },
    { name: `emp${n}_from`, label: `Employer ${n}: started`, type: 'date' },
    { name: `emp${n}_to`, label: `Employer ${n}: ended (blank if you still work there)`, type: 'date' },
    { name: `emp${n}_title`, label: `Employer ${n}: job title`, type: 'text' },
    { name: `emp${n}_duties`, label: `Employer ${n}: duties`, type: 'text' },
    { name: `emp${n}_supervisor`, label: `Employer ${n}: supervisor's name`, type: 'text' },
    { name: `emp${n}_may_contact`, label: `Employer ${n}: may we contact them?`, type: 'choice', options: YES_NO },
    { name: `emp${n}_why_not`, label: `Employer ${n}: if not, why not?`, type: 'text' },
    { name: `emp${n}_reason_leaving`, label: `Employer ${n}: reason for leaving`, type: 'text' },
    {
      name: `emp${n}_termination_reason`,
      label: `Employer ${n}: what will this employer say was the reason your job ended?`,
      type: 'text',
    },
    { name: `emp${n}_disciplined`, label: `Employer ${n}: were you ever disciplined? If so, for what?`, type: 'text' },
    {
      name: `emp${n}_notice`,
      label: `Employer ${n}: if you resigned, how much notice did you give? If none, explain.`,
      type: 'text',
    },
  ].map((f) => ({ ...f, section: EXPERIENCE }));

const terminations = [
  {
    name: 'terminated_before',
    label: 'Have you ever been fired or asked to resign from any job?',
    type: 'choice',
    options: YES_NO,
    required: true,
  },
  { name: 'terminated_count', label: 'If yes, how many times?', type: 'text', maxLength: 5 },
  {
    name: 'resign_choice',
    label: 'Have you ever been given the choice to resign rather than be fired?',
    type: 'choice',
    options: YES_NO,
    required: true,
  },
  { name: 'resign_choice_count', label: 'If yes, how many times?', type: 'text', maxLength: 5 },
  {
    name: 'termination_explanation',
    label: 'If you answered yes to either question, please explain each time',
    type: 'textarea',
  },
].map((f) => ({ ...f, section: EXPERIENCE }));

const skills = [
  {
    name: 'skills',
    label: 'Special skills, training or experience for this position',
    type: 'textarea',
  },
  {
    name: 'licenses',
    label:
      'Licenses or certifications you hold for this position, and whether any related license or certification ' +
      'was ever suspended, revoked or ended',
    type: 'textarea',
  },
].map((f) => ({ ...f, section: SKILLS }));

const references = [1, 2]
  .flatMap((n) => [
    { name: `ref${n}_name`, label: `Reference ${n}: name`, type: 'text' },
    { name: `ref${n}_position`, label: `Reference ${n}: position`, type: 'text' },
    { name: `ref${n}_company`, label: `Reference ${n}: company`, type: 'text' },
    { name: `ref${n}_relationship`, label: `Reference ${n}: work relationship (supervisor, co-worker)`, type: 'text' },
    { name: `ref${n}_contact`, label: `Reference ${n}: phone or email`, type: 'text' },
  ])
  .map((f) => ({ ...f, section: REFERENCES }));

const disclosure = [
  {
    name: 'waive_public_records',
    label:
      'I waive my right to receive public record information about me within seven days (see the California ' +
      'Public Records Disclosure below). Leave unticked to keep this right.',
    type: 'checkbox',
    section: DISCLOSURE,
  },
];

export const APPLICATION_FIELDS = [
  ...about,
  ...availability,
  ...education,
  ...employer(1),
  ...employer(2),
  ...terminations,
  ...skills,
  ...references,
  ...disclosure,
];

// Shown before the questions (from page 1 of the paper form).
export const APPLICATION_INTRO = [
  'Please answer all questions. A résumé is not a substitute for a completed application.',
  'We are an equal opportunity employer. Applicants are considered for positions without regard to veteran/military ' +
    'status, race, color, religion, sex/gender, national origin, ancestry, age, disability, genetic information, ' +
    'pregnancy (including childbirth, lactation, and related medical conditions), alienage or citizenship status, ' +
    'sexual orientation, gender identity or expression, or any other category protected by applicable federal, ' +
    'state, or local laws.',
  'THIS APPLICATION FOR EMPLOYMENT IS NOT AN EMPLOYMENT CONTRACT.',
  'The Company provides reasonable accommodations to applicants with disabilities to assist in the hiring process, ' +
    'as required by applicable federal, state, and local law. To ask for an accommodation, reply to the email that ' +
    'sent you this link.',
].join('\n\n');

// The Applicant Certification and the statements on pages 3 and 4, which the
// applicant agrees to by signing. Copied word for word from the paper form.
export const APPLICATION_CERTIFICATION = [
  "I understand and agree that if driving is a requirement of the job for which I am applying, my employment and/or continued employment is contingent on possessing a valid driver's license for the state in which I reside and automobile liability insurance in an amount equal to the minimum required by the state where I reside.",
  "I understand that the Company may now have, or may establish, a drug-free workplace or drug and/or alcohol testing program consistent with applicable federal, state, and local law. If the Company has such a program and I am offered a conditional offer of employment, I understand that if a pre-employment (post-offer) unlawful drug and/or alcohol test is positive, the employment offer may be withdrawn where allowed by law. I agree to work under the conditions requiring a drug-free workplace, consistent with applicable federal, state, and local law. I also understand that all employees of the location, pursuant to the Company's policy and federal, state, and local law, may be subject to urinalysis or other medically recognized tests designed to detect the presence of alcohol or illegal or controlled drugs. If employed, I understand that alcohol and/or drug testing may be a condition of continual employment and I agree to undergo alcohol and drug testing consistent with the Company's policies and applicable federal, state, and local law.",
  'If employed by the Company, I understand and agree that the Company, to the extent permitted by federal, state, and local law, may exercise its right, without prior warning or notice, to conduct investigations of Company property (including, but not limited to, files, lockers, desks, vehicles, and computers) and, in certain circumstances, my personal property. I UNDERSTAND THAT I HAVE NO EXPECTATION OF PRIVACY IN COMPANY PROPERTY.',
  'I understand and agree that as a condition of employment and to the extent permitted by federal, state, and local law, I may be required to sign a confidentiality, restrictive covenant, and/or conflict of interest statement.',
  'I certify that all the information on this application, my résumé, or any supporting documents I may present during any interview is and will be true, complete and accurate, to the best of my knowledge. I understand that any falsification, misrepresentation, or omission of any information may result in disqualification from further consideration for employment or, if employed, disciplinary action, up to and including immediate dismissal, regardless of when such information is discovered.',
  'The Company considers this Application for Employment to be a part of the personnel record.',
  'THIS COMPANY IS AN AT-WILL EMPLOYER WHERE ALLOWED BY APPLICABLE STATE LAW. THIS MEANS THAT REGARDLESS OF ANY PROVISION IN THIS APPLICATION, IF HIRED, THE COMPANY OR I MAY TERMINATE THE EMPLOYMENT RELATIONSHIP AT ANY TIME, FOR ANY REASON, WITH OR WITHOUT CAUSE OR NOTICE. NOTHING IN THIS APPLICATION OR IN ANY DOCUMENT OR STATEMENT, WRITTEN OR ORAL, SHALL LIMIT THE RIGHT TO TERMINATE EMPLOYMENT AT-WILL. I UNDERSTAND THAT NO COMPANY EMPLOYEE OR REPRESENTATIVE HAS THE AUTHORITY TO ENTER INTO A CONTRACT REGARDING DURATION OF TERMS AND CONDITIONS OF EMPLOYMENT OTHER THAN THE PRESIDENT/CEO OF THE COMPANY AND THEN ONLY BY MEANS OF A WRITTEN CONTRACT SIGNED BY THE PRESIDENT/CEO.',
  'I authorize the Company and/or its agents to confirm all statements contained in this application and/or résumé as it relates to the position I am seeking, to the extent permitted by federal, state, or local law. Federal law and some states require a separate disclosure and consent when obtaining background reports from a consumer reporting agency. I understand I will be asked to complete any requisite consent forms for the background check which may be required by federal, state and/or local law. I agree to sign these forms and understand that my offer of employment may be conditional upon the background check.',
  'I AUTHORIZE AND CONSENT TO, WITHOUT RESERVATION, ANY PARTY OR AGENCY CONTACTED BY THIS EMPLOYER (INCLUDING ANY AND ALL PRIOR EMPLOYERS OF MINE) TO FURNISH INFORMATION REGARDING MY PREVIOUS EMPLOYMENT HISTORY AND/OR ANY OF THE ABOVE-MENTIONED INFORMATION. I hereby release, discharge, and hold harmless, to the extent permitted by federal, state, and local law, any party delivering information to the Company pursuant to this authorization from any liability, claims, charges, or causes of action which I may have as a result of the delivery or disclosure of the above requested information. I hereby release from liability the Company for seeking such information and all other persons, corporations, or organizations furnishing such information.',
  'If hired by the Company, I understand that I will be required to provide genuine documentation establishing my identity and eligibility to be legally employed in the United States by this Company as required by the Immigration Reform and Control Act of 1986. I also understand this Company employs only individuals who are legally eligible to work in the United States.',
  'CALIFORNIA PUBLIC RECORDS DISCLOSURE: I acknowledge that in connection with my application for employment or subsequent employment, The Company may collect, assemble, evaluate, compile, report, transmit, transfer or communicate information on my character, general reputation, personal characteristics or mode of living which are matters of public record without using a third-party investigative consumer reporting agency. Matters of public record are defined as records documenting an arrest, indictment, conviction, civil judicial action, tax lien, or outstanding judgment. I understand that such public record information generally must be disclosed to me within seven days of the date the information is received, regardless of whether it is received orally or in writing. I understand that I may waive my right to receive such information.',
  'To the extent required by applicable law, the Company maintains a smoke-free workplace.',
  'FEDERAL AND/OR STATE LAW MAY PROHIBIT THE USE OF LIE DETECTOR, POLYGRAPH OR SIMILAR TEST AS WELL. (The printed form also includes notices for applicants in Florida, Maryland, Massachusetts, Michigan and Rhode Island.)',
  'I CERTIFY THAT ALL OF THE INFORMATION THAT I HAVE PROVIDED ON THIS APPLICATION IS TRUE, ACCURATE, AND COMPLETE.',
].join('\n\n');
