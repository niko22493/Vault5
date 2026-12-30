export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    // Los asuntos van en español: se permiten nombres propios y siglas (PS5, SMB, FTP).
    'subject-case': [0],
    'body-max-line-length': [1, 'always', 120],
  },
};
