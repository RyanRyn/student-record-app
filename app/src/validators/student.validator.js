'use strict';

/**
 * Server-side validation and sanitisation of the student form.
 *
 * Changes from the original code:
 *  - email is now validated (it was not checked at all before);
 *  - every field has a maximum length matching the database column;
 *  - phone numbers accept local and international formats
 *    (7-15 digits, optional +, spaces, dashes and brackets);
 *  - input is no longer HTML-escaped before it is saved. The original
 *    called .escape(), which stored "O'Neil" as "O&#x27;Neil" and then showed
 *    the escaped text on screen. We store the clean text and rely on
 *    Mustache's automatic output encoding ({{ }}) to prevent XSS.
 */
const { body } = require('express-validator');

const NAME_RE = /^[\p{L}\p{M}][\p{L}\p{M}\s.,'’\-/@()]*$/u;
const PLACE_RE = /^[\p{L}\p{M}][\p{L}\p{M}\s.,'’\-/()]*$/u;
const PHONE_CHARS_RE = /^\+?[0-9(][0-9\s\-()]*$/;

const collapseSpaces = (value) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');

function phoneValidator(value) {
  if (!PHONE_CHARS_RE.test(value)) {
    throw new Error('Phone number may contain digits, spaces, dashes, brackets and a leading + only.');
  }
  const digits = value.replace(/\D/g, '').length;
  if (digits < 7 || digits > 15) {
    throw new Error('Phone number must contain between 7 and 15 digits, e.g. +60 12-345 6789.');
  }
  return true;
}

const studentRules = [
  body('name')
    .customSanitizer(collapseSpaces)
    .notEmpty().withMessage('Name is required.').bail()
    .isLength({ min: 2, max: 100 }).withMessage('Name must be between 2 and 100 characters.').bail()
    .matches(NAME_RE).withMessage("Name may contain letters, spaces and the characters . , ' - / @ ( ) only."),

  body('email')
    .customSanitizer(collapseSpaces)
    .notEmpty().withMessage('Email address is required.').bail()
    .isLength({ max: 255 }).withMessage('Email address must be at most 255 characters.').bail()
    .isEmail().withMessage('Enter a valid email address, e.g. name@example.com.').bail()
    .customSanitizer((value) => value.toLowerCase()),

  body('phone')
    .customSanitizer(collapseSpaces)
    .notEmpty().withMessage('Phone number is required.').bail()
    .isLength({ max: 25 }).withMessage('Phone number must be at most 25 characters.').bail()
    .custom(phoneValidator),

  body('address')
    .customSanitizer(collapseSpaces)
    .notEmpty().withMessage('Address is required.').bail()
    .isLength({ min: 5, max: 255 }).withMessage('Address must be between 5 and 255 characters.'),

  body('city')
    .customSanitizer(collapseSpaces)
    .notEmpty().withMessage('City is required.').bail()
    .isLength({ min: 2, max: 100 }).withMessage('City must be between 2 and 100 characters.').bail()
    .matches(PLACE_RE).withMessage("City may contain letters, spaces and the characters . , ' - / ( ) only."),

  body('state')
    .customSanitizer(collapseSpaces)
    .notEmpty().withMessage('State is required.').bail()
    .isLength({ min: 2, max: 100 }).withMessage('State must be between 2 and 100 characters.').bail()
    .matches(PLACE_RE).withMessage("State may contain letters, spaces and the characters . , ' - / ( ) only."),
];

// Suggestions shown in the State field (free text is still allowed).
const MALAYSIAN_STATES = [
  'Johor', 'Kedah', 'Kelantan', 'Kuala Lumpur', 'Labuan', 'Melaka', 'Negeri Sembilan', 'Pahang',
  'Perak', 'Perlis', 'Pulau Pinang', 'Putrajaya', 'Sabah', 'Sarawak', 'Selangor', 'Terengganu',
];

module.exports = { studentRules, phoneValidator, MALAYSIAN_STATES, NAME_RE, PLACE_RE };
