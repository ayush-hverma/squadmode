/**
 * Extracts Mermaid code from text/markdown
 */
export const extractMermaidCode = (text: string): string => {
  // Extract mermaid code from markdown code blocks
  const mermaidRegex = /```mermaid\n([\s\S]*?)```/i;
  const match = text.match(mermaidRegex);

  let mermaidCode = '';

  if (match && match[1]) {
    mermaidCode = match[1].trim();
  } else if (
    text.includes('graph') ||
    text.includes('flowchart') ||
    text.includes('erDiagram') ||
    text.includes('sequenceDiagram')
  ) {
    // If no code block, check if the entire response is mermaid
    mermaidCode = text.trim();
  }

  if (!mermaidCode) {
    return '';
  }

  // Sanitize common syntax errors
  mermaidCode = sanitizeMermaidCode(mermaidCode);

  return mermaidCode;
};

/**
 * Sanitizes common Mermaid syntax errors
 */
export const sanitizeMermaidCode = (code: string): string => {
  // Fix subgraphs without proper identifier[Label] syntax
  // Pattern: subgraph SomeName (without brackets) -> subgraph SomeName[SomeName]
  code = code.replace(/subgraph\s+([a-zA-Z0-9_-]+)\s*$/gm, (match, name) => {
    // Convert name to valid identifier (alphanumeric + underscores only)
    const identifier = name.replace(/[^a-zA-Z0-9_]/g, '_');
    // Use the original name with spaces/hyphens replaced as the label
    const label = name.replace(/_/g, ' ').replace(/-/g, ' ');
    return `subgraph ${identifier}[${label}]`;
  });

  // Also fix when there's content on the same line: subgraph Name\n content
  code = code.replace(/subgraph\s+([a-zA-Z0-9_-]+)\s*\n/g, (match, name) => {
    const identifier = name.replace(/[^a-zA-Z0-9_]/g, '_');
    const label = name.replace(/_/g, ' ').replace(/-/g, ' ');
    return `subgraph ${identifier}[${label}]\n`;
  });

  // Replace quoted subgraph syntax with newer format
  code = code.replace(/subgraph\s+"([^"]+)"/g, (match, label) => {
    const identifier = label.replace(/\s+/g, '_').replace(/[^a-zA-Z0-9_]/g, '');
    return `subgraph ${identifier}[${label}]`;
  });

  // Fix common sequence diagram arrow errors - CRITICAL FIX
  // Fix "--> >" to "-->>" (response arrow) - this is the main issue
  code = code.replace(/-->\s+>/g, '-->>');
  // Fix "- ->" to "-->"
  code = code.replace(/-\s+->/g, '-->');
  // Fix "- >>" to "->>"
  code = code.replace(/-\s+>>/g, '->>');

  // Fix ERD attribute order: "INT user_id PK" -> "user_id INT PK"
  if (code.includes('erDiagram')) {
    const lines = code.split('\n');
    const fixedLines = lines.map((line) => {
      // Match pattern: whitespace + DATATYPE + attribute_name + optional constraints
      // Common data types: INT, VARCHAR, TEXT, DATETIME, BOOLEAN, DECIMAL, FLOAT, etc.
      const erdAttributeMatch = line.match(
        /^(\s+)(INT|VARCHAR|TEXT|DATETIME|BOOLEAN|DECIMAL|FLOAT|DOUBLE|CHAR|DATE|TIME|TIMESTAMP|BLOB|ENUM)(\([^)]+\))?\s+(\w+)(\s+.+)?$/i
      );

      if (erdAttributeMatch) {
        const [, whitespace, dataType, typeParam, attributeName, constraints] = erdAttributeMatch;
        const fullDataType = dataType + (typeParam || '');
        return `${whitespace}${attributeName} ${fullDataType}${constraints || ''}`;
      }
      return line;
    });
    code = fixedLines.join('\n');
  }

  // For sequence diagrams, ensure all participants are declared
  if (code.includes('sequenceDiagram')) {
    const lines = code.split('\n');
    const participants = new Set<string>();
    const usedParticipants = new Set<string>();

    // Find declared participants
    lines.forEach((line) => {
      const participantMatch = line.match(/^\s*participant\s+(\w+)/);
      if (participantMatch) {
        participants.add(participantMatch[1]);
      }
    });

    // Find used participants in interactions
    lines.forEach((line) => {
      const arrowMatch = line.match(/^\s*(\w+)\s*(->>|-->>|->|-->)\s*(\w+)/);
      if (arrowMatch) {
        usedParticipants.add(arrowMatch[1]);
        usedParticipants.add(arrowMatch[3]);
      }
    });

    // Add missing participants
    const missingParticipants = Array.from(usedParticipants).filter((p) => !participants.has(p));
    if (missingParticipants.length > 0) {
      const sequenceDiagramIndex = lines.findIndex((line) => line.includes('sequenceDiagram'));
      if (sequenceDiagramIndex !== -1) {
        const newParticipants = missingParticipants.map((p) => `    participant ${p}`);
        lines.splice(sequenceDiagramIndex + 1, 0, ...newParticipants);
        code = lines.join('\n');
      }
    }
  }

  // Remove any extra spaces before 'end' keywords
  code = code.replace(/\s+end\s*$/gm, '\n    end');

  // Ensure proper spacing around arrows (but not for sequence diagrams)
  if (!code.includes('sequenceDiagram')) {
    code = code.replace(/\s*-->\s*/g, ' --> ');
    code = code.replace(/\s*---\s*/g, ' --- ');
  }

  // Remove any trailing spaces
  code = code.split('\n').map((line) => line.trimEnd()).join('\n');

  return code.trim();
};

/**
 * Extracts text from a PDF file
 */
export const extractPDFText = async (file: File, apiUrl: string): Promise<string> => {
  const formData = new FormData();
  formData.append('file', file);

  try {
    const response = await fetch(`${apiUrl}/api/parse-pdf`, {
      method: 'POST',
      body: formData,
    });

    if (!response.ok) {
      throw new Error('Failed to extract PDF text');
    }

    const data = await response.json();
    return data.text || '';
  } catch (error) {
    console.error('PDF extraction error:', error);
    throw new Error('Failed to extract text from PDF');
  }
};

