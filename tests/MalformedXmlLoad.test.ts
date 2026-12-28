/**
 * Loading a document that is not well-formed stops at the first error.
 *
 * sax carries on after an error and reports the next one for nearly every
 * character that follows. A megabyte of '<' used to produce about a million
 * errors, each written to the console, and held the process for seconds —
 * enough for anyone allowed to send XML to a service to stall it with a few
 * small requests. A document that is not well-formed cannot be read any
 * further anyway, so there is nothing to gain by going on.
 */
import { describe, expect, it, vi } from 'vitest';
import { EResourceSetImpl, URI, XMIResource } from '../src/index';

/** A document that goes wrong right after the first tag, `kb` kilobytes long. */
function malformed(kb: number): string {
  return '<a>' + '<'.repeat(kb * 1024);
}

function load(xml: string): XMIResource {
  const resource = new XMIResource(URI.createURI('malformed.xmi'));
  new EResourceSetImpl().getResources().add?.(resource);
  try {
    (resource as unknown as { loadFromString(s: string): void }).loadFromString(xml);
  } catch {
    // Expected: the document is rejected. The errors are read off the resource.
  }
  return resource;
}

describe('loading a document that is not well-formed', () => {
  it('reports a handful of errors, not one per character', () => {
    // The guard that matters: without stopping at the first error this is
    // roughly one error per character, so a megabyte yields about a million.
    const errors = load(malformed(1024)).getErrors();
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.length).toBeLessThan(10);
  });

  it('costs no more for a large document than for a small one', () => {
    // Deliberately generous: before stopping at the first error, a megabyte
    // took seconds and ten megabytes proportionally longer. The point is that
    // the work no longer grows with what follows the error, not the exact ms.
    const started = performance.now();
    load(malformed(10 * 1024));
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it('puts the parse error on the resource', () => {
    const messages = load(malformed(1)).getErrors().map((e) => e.message);
    expect(messages.some((m) => /Unencoded </.test(m))).toBe(true);
  });

  it('still throws, so a caller that relies on it is unaffected', () => {
    const resource = new XMIResource(URI.createURI('malformed.xmi'));
    new EResourceSetImpl().getResources().add?.(resource);
    expect(() =>
      (resource as unknown as { loadFromString(s: string): void }).loadFromString(malformed(1))
    ).toThrow();
  });

  it('writes nothing to the console', () => {
    // The caller decides what to do with a bad document; a library that
    // prints takes that decision away and, here, printed a million lines.
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      load(malformed(64));
      expect(error).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
      warn.mockRestore();
    }
  });
});
