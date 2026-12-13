import { classifySmtpError } from './mail-error-classifier';

describe('classifySmtpError', () => {
  it('classifies DNS lookup failures without leaking internal host details', () => {
    const result = classifySmtpError(
      Object.assign(new Error('getaddrinfo ENOTFOUND internal.corp.local'), {
        code: 'ENOTFOUND',
      }),
    );
    expect(result.code).toBe('MAIL_DNS_FAILED');
    expect(result.stage).toBe('dns');
    expect(result.message).not.toContain('internal.corp.local');
  });

  it('classifies connection timeout and connection refused cleanly', () => {
    expect(
      classifySmtpError(
        Object.assign(new Error('Connection timeout'), {
          code: 'ETIMEDOUT',
          command: 'CONN',
        }),
      ).code,
    ).toBe('MAIL_CONNECTION_TIMEOUT');

    const refused = classifySmtpError(
      Object.assign(new Error('connect ECONNREFUSED 10.0.0.2:465'), {
        code: 'ECONNREFUSED',
      }),
    );
    expect(refused.code).toBe('MAIL_CONNECTION_REFUSED');
    expect(refused.stage).toBe('connect');
    expect(refused.message).not.toContain('10.0.0.2');
  });

  it('distinguishes TLS certificate verification errors from TLS handshake/version mismatches', () => {
    expect(
      classifySmtpError(
        Object.assign(new Error('self signed certificate'), {
          code: 'DEPTH_ZERO_SELF_SIGNED_CERT',
        }),
      ).code,
    ).toBe('MAIL_TLS_CERT_INVALID');

    expect(
      classifySmtpError(
        Object.assign(new Error('wrong version number'), {
          code: 'ERR_SSL_WRONG_VERSION_NUMBER',
        }),
      ).code,
    ).toBe('MAIL_TLS_HANDSHAKE_FAILED');
  });

  it('classifies SMTP auth, sender rejection, recipient rejection, and policy rejections with safe smtpCode', () => {
    expect(
      classifySmtpError(
        Object.assign(new Error('Invalid login: 535 Authentication failed'), {
          code: 'EAUTH',
          command: 'AUTH PLAIN',
          responseCode: 535,
        }),
      ),
    ).toMatchObject({
      code: 'MAIL_AUTH_FAILED',
      stage: 'auth',
      smtpCode: 535,
    });

    expect(
      classifySmtpError(
        Object.assign(new Error('553 Mail from must equal authorized user'), {
          code: 'EENVELOPE',
          command: 'MAIL FROM',
          responseCode: 553,
        }),
      ),
    ).toMatchObject({
      code: 'MAIL_SENDER_REJECTED',
      stage: 'mail_from',
      smtpCode: 553,
    });

    expect(
      classifySmtpError(
        Object.assign(new Error('550 User unknown'), {
          code: 'EENVELOPE',
          command: 'RCPT TO',
          responseCode: 550,
        }),
      ),
    ).toMatchObject({
      code: 'MAIL_RECIPIENT_REJECTED',
      stage: 'rcpt_to',
      smtpCode: 550,
    });

    expect(
      classifySmtpError(
        Object.assign(new Error('501 Syntactically invalid HELO argument'), {
          command: 'EHLO',
          responseCode: 501,
        }),
      ),
    ).toMatchObject({
      code: 'MAIL_POLICY_REJECTED',
      stage: 'ehlo',
      smtpCode: 501,
    });
  });
});
