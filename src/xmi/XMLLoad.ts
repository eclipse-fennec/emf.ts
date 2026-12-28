/**
 * Copyright (c) 2024-2025 Data In Motion Consulting GmbH, Stadt Jena, Software Hochstein GmbH
 * All rights reserved. This program and the accompanying materials
 * are made available under the terms of the Eclipse Public License v2.0
 * which accompanies this distribution, and is available at
 * http://www.eclipse.org/legal/epl-v20.html
 */

import sax from 'sax';
import { Resource } from '../Resource.js';
import { XMLHelper, XMLHelperImpl } from './XMLHelper.js';
import { XMLHandler, AttributesImpl, XML_NS, MissingPackage } from './XMLHandler.js';

/**
 * XMLLoad - sets up SAX parser and invokes handler
 */
export class XMLLoad {
  protected helper: XMLHelper;

  constructor(helper?: XMLHelper) {
    this.helper = helper || new XMLHelperImpl();
  }

  /**
   * Load resource from string.
   *
   * Returns the namespace URIs the parse could not resolve, so a caller with
   * an asynchronous loading path can fetch them and try again (#88).
   */
  load(resource: Resource, xmlString: string, options?: Map<string, any>): MissingPackage[] {
    const opts = options || new Map();
    const handler = this.makeDefaultHandler(resource, opts);

    const parser = sax.parser(true, {
      xmlns: true,
      position: true,
      trim: false
    });

    const attribs = new AttributesImpl();

    // Handle XML declaration
    parser.onprocessinginstruction = (node) => {
      if (node.name === 'xml') {
        // Extract encoding and version if needed
      }
    };

    // Handle start tag
    parser.onopentag = (tag) => {
      attribs.clear();

      // Handle namespace declarations and regular attributes
      // sax returns QualifiedTag when xmlns: true
      const qualifiedTag = tag as sax.QualifiedTag;
      for (const [key, attr] of Object.entries(qualifiedTag.attributes)) {
        const qualifiedAttr = attr as sax.QualifiedAttribute;
        const qName = qualifiedAttr.prefix ? `${qualifiedAttr.prefix}:${qualifiedAttr.local}` : qualifiedAttr.local;

        // Namespace declaration
        if (qualifiedAttr.prefix === 'xmlns' || qualifiedAttr.name === 'xmlns') {
          const prefix = qualifiedAttr.prefix === 'xmlns' ? qualifiedAttr.local : '';
          handler.startPrefixMapping(prefix, qualifiedAttr.value);
        }

        attribs.add(qName, qualifiedAttr.local, qualifiedAttr.uri, qualifiedAttr.value);
      }

      // Update line/column
      (handler as any).lineNumber = parser.line;
      (handler as any).columnNumber = parser.column;

      handler.startElement(qualifiedTag.uri, qualifiedTag.local, qualifiedTag.name, attribs);
    };

    // Handle end tag
    parser.onclosetag = (tagName) => {
      const colonIndex = tagName.indexOf(':');
      const localName = colonIndex >= 0 ? tagName.substring(colonIndex + 1) : tagName;
      handler.endElement('', localName, tagName);
    };

    // Handle text content
    parser.ontext = (text) => {
      if (text.trim()) {
        handler.characters(text);
      }
    };

    parser.oncdata = (cdata) => {
      handler.characters(cdata);
    };

    // Handle errors.
    //
    // Stop at the first one. sax carries on after an error and reports the
    // next one for nearly every character that follows, so a document that
    // goes wrong early costs time in proportion to its whole length: a
    // megabyte of '<' produced about a million errors and took seconds, where
    // the same document rejected at once takes under a millisecond. A
    // document that is not well-formed cannot be read any further anyway, so
    // nothing is gained by going on.
    let parseError: Error | undefined;
    parser.onerror = (err) => {
      parseError = err;
      throw err;
    };

    // Parse the XML
    try {
      parser.write(xmlString).close();
    } catch (err) {
      // Both the error thrown above and anything sax throws by itself land
      // here. close() reports the first one it still holds, which may be the
      // same error again; either way the document is rejected on one error.
      const error = err instanceof Error ? err : new Error(String(err));
      (handler as any).error((parseError ?? error).message);
      this.transferErrors(handler, resource);
      throw parseError ?? error;
    }

    // End document
    handler.endDocument();

    this.transferErrors(handler, resource);

    return handler.getMissingPackages();
  }

  /**
   * Move the errors the handler collected onto the resource, so the caller
   * reads them there rather than off the console.
   *
   * Called on the way out of a failed parse as well, because a document that
   * is rejected is exactly the one whose errors the caller wants.
   */
  protected transferErrors(handler: XMLHandler, resource: Resource): void {
    this.transfer(handler.getErrors(), resource.getErrors?.bind(resource));
    this.transfer(handler.getWarnings?.(), resource.getWarnings?.bind(resource));
  }

  /** Move one list of findings onto the resource, splitting off line and column. */
  private transfer(
    found: Error[] | undefined,
    target: (() => Array<{ message: string; line?: number; column?: number }>) | undefined
  ): void {
    if (!found?.length || !target) {
      return;
    }
    const list = target();
    for (const err of found) {
      // Parse line/column from error message if available
      const match = err.message.match(/\[Line\s*(\d+),?\s*Col\s*(\d+)\]\s*(.*)/i);
      if (match) {
        list.push({
          message: match[3] || err.message,
          line: parseInt(match[1], 10),
          column: parseInt(match[2], 10)
        });
      } else {
        list.push({ message: err.message });
      }
    }
  }

  /**
   * Create the default handler for loading
   */
  protected makeDefaultHandler(resource: Resource, options: Map<string, any>): XMLHandler {
    return new XMLHandler(resource, this.helper, options);
  }
}

/**
 * XMI-specific loader
 */
export class XMILoad extends XMLLoad {
  constructor(helper?: XMLHelper) {
    super(helper || new XMIHelperImpl());
  }

  protected makeDefaultHandler(resource: Resource, options: Map<string, any>): XMLHandler {
    return new XMIHandler(resource, this.helper, options);
  }
}

/**
 * XMI-specific helper
 */
export class XMIHelperImpl extends XMLHelperImpl {
  // XMI-specific helper methods can be added here
}

/**
 * XMI-specific handler
 */
export class XMIHandler extends XMLHandler {
  protected xmiVersion: string = '2.0';

  constructor(resource: Resource, helper: XMLHelper, options: Map<string, any>) {
    super(resource, helper, options);
  }

  protected recordHeaderInformation(): void {
    // Record XMI version from root element
    if (this.attribs) {
      const version = this.attribs.getValueByQName('xmi:version');
      if (version) {
        this.xmiVersion = version;
      }
    }
  }

  protected getXSIType(): string | null {
    // XMI uses both xsi:type and xmi:type
    let type = super.getXSIType();
    if (!type && this.attribs) {
      type = this.attribs.getValueByQName('xmi:type');
    }
    return type;
  }

  protected handleId(obj: EObject, id: string): void {
    // Store ID for later resolution
    // Resource can track ID -> EObject mapping
    if (this.resource && 'setID' in this.resource) {
      (this.resource as any).setID(obj, id);
    }
  }
}

// Need to import EObject for the XMIHandler
import { EObject } from '../EObject.js';
