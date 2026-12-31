export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    // Cada asunto va en inglés y en español, con nombres propios y siglas (PS5, SMB, FTP).
    'subject-case': [0],
    'header-max-length': [2, 'always', 200],
    'body-max-line-length': [0],
  },
};
