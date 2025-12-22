const express = require('express');
const router = express.Router();
const { authMiddleware } = require('./documents');
const Diagram = require('../data_models/diagram');
const {
  HLD_SYSTEM_INSTRUCTION,
  LLD_SYSTEM_INSTRUCTION,
  ERD_SYSTEM_INSTRUCTION,
} = require('../prompts/diagram-generation/systemInstructions');
const {
  buildHLDPrompt,
  buildLLDPrompt,
  buildERDPrompt,
} = require('../prompts/diagram-generation/promptTemplates');

// Generate diagram by internally calling /api/generate
router.post('/generate', authMiddleware, async (req, res) => {
  try {
    const { type, prdContent, repoUrl, useRepoContext, fileList, pklFilename } = req.body;

    if (!type) {
      return res.status(400).json({ error: 'Diagram type is required' });
    }

    // Validate that either PRD content or repo URL is provided
    if (!prdContent && !repoUrl) {
      return res.status(400).json({ error: 'Either PRD content or repository URL is required' });
    }

    let contextContent = '';

    // If using repository context, search for relevant files
    if (useRepoContext && repoUrl) {
      try {
        // Extract owner and repo name from URL
        const repoMatch = repoUrl.match(/github\.com\/([^\/]+)\/([^\/]+)/);
        if (!repoMatch) {
          return res.status(400).json({ error: 'Invalid GitHub repository URL' });
        }

        const owner = repoMatch[1];
        let repoName = repoMatch[2];
        // Remove .git suffix if present
        repoName = repoName.replace(/\.git$/, '');
        // Remove any trailing slashes
        repoName = repoName.replace(/\/$/, '');
        
        console.log(`Diagram generation for repo: ${owner}/${repoName}`);
        
        // Use Qdrant collection instead of pkl files
        const { getCollectionName, collectionExists } = require('../utils/qdrantClient');
        const { searchRepo } = require('../utils/repoSearchNative');
        
        const collectionName = getCollectionName(owner, repoName);
        console.log(`Looking for Qdrant collection: ${collectionName}`);
        
        // Check if collection exists
        const exists = await collectionExists(collectionName);
        if (!exists) {
          console.error(`Qdrant collection not found: ${collectionName}`);
          return res.status(400).json({ 
            error: `Repository embeddings not found. Please load the repository first to generate embeddings.`,
            details: `Collection "${collectionName}" does not exist in Qdrant`
          });
        }
        
        console.log(`Found Qdrant collection: ${collectionName}`);

        // Build search query based on diagram type
        let searchQuery = '';
        switch (type) {
          case 'hld':
            searchQuery = 'system architecture main components services API database';
            break;
          case 'lld':
            searchQuery = 'class methods functions implementation business logic';
            break;
          case 'erd':
            searchQuery = 'database models schema entities relationships data structure';
            break;
          default:
            searchQuery = 'code structure architecture';
        }

        console.log(`Searching Qdrant collection with query: "${searchQuery}"`);

        // Search using Qdrant native search
        const searchResults = await searchRepo(collectionName, searchQuery, 10);
        console.log(`Search successful, found ${searchResults.length} results`);

        // searchResults is an array of objects with path, content, and score
        const files = searchResults;

        // Build context content from search results
        if (files.length > 0) {
          contextContent = 'Repository Context (relevant files):\n\n';
          files.forEach((file, index) => {
            contextContent += `File ${index + 1}: ${file.path}\n`;
            contextContent += `${file.content}\n\n`;
          });
        } else {
          // Fallback to file list if search didn't return results
          if (fileList && fileList.length > 0) {
            contextContent = 'Repository Structure:\n\n';
            contextContent += fileList.map(f => `- ${f.path}`).join('\n');
          } else {
            contextContent = `Repository: ${repoUrl}\n\nPlease analyze the repository structure and generate an appropriate diagram.`;
          }
        }

      } catch (error) {
        console.error('Error searching repository:', error);
        // Fallback to basic context if search fails
        contextContent = `Repository: ${repoUrl}\n\n`;
        if (fileList && fileList.length > 0) {
          contextContent += 'Files in repository:\n' + fileList.map(f => `- ${f.path}`).join('\n');
        }
      }
    } else {
      // Use PRD content as context
      contextContent = prdContent;
    }

    let systemInstruction = '';
    let prompt = '';

    switch (type) {
      case 'hld':
        systemInstruction = HLD_SYSTEM_INSTRUCTION;
        prompt = buildHLDPrompt(contextContent);
        break;
      case 'lld':
        systemInstruction = LLD_SYSTEM_INSTRUCTION;
        prompt = buildLLDPrompt(contextContent);
        break;
      case 'erd':
        systemInstruction = ERD_SYSTEM_INSTRUCTION;
        prompt = buildERDPrompt(contextContent);
        break;
      default:
        return res.status(400).json({ error: 'Invalid diagram type' });
    }

    // Call the internal /api/generate endpoint
    const PORT = process.env.PORT || 3000;
    const baseUrl = process.env.BASE_URL || `http://localhost:${PORT}`;
    
    const aiResponse = await fetch(`${baseUrl}/api/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        prompt,
        systemInstruction
      })
    });

    if (!aiResponse.ok) {
      const errorData = await aiResponse.json().catch(() => ({}));
      return res.status(500).json({ error: 'Failed to generate diagram', details: errorData });
    }

    const aiData = await aiResponse.json();
    const content = aiData?.content;

    if (!content) {
      return res.status(500).json({ error: 'No content generated from AI' });
    }

    res.json({ content });
  } catch (error) {
    console.error('Diagram generation error:', error);
    res.status(500).json({ error: 'Internal server error', details: error.message });
  }
});

// Get diagram prompts based on type (legacy endpoint - kept for backwards compatibility)
router.post('/prompts', async (req, res) => {
  try {
    const { type, prdContent } = req.body;

    if (!type || !prdContent) {
      return res.status(400).json({ error: 'Type and PRD content are required' });
    }

    let systemInstruction = '';
    let prompt = '';

    switch (type) {
      case 'hld':
        systemInstruction = HLD_SYSTEM_INSTRUCTION;
        prompt = buildHLDPrompt(prdContent);
        break;
      case 'lld':
        systemInstruction = LLD_SYSTEM_INSTRUCTION;
        prompt = buildLLDPrompt(prdContent);
        break;
      case 'erd':
        systemInstruction = ERD_SYSTEM_INSTRUCTION;
        prompt = buildERDPrompt(prdContent);
        break;
      default:
        return res.status(400).json({ error: 'Invalid diagram type' });
    }

    res.json({ systemInstruction, prompt });
  } catch (error) {
    console.error('Error getting diagram prompts:', error);
    res.status(500).json({ error: 'Failed to get diagram prompts' });
  }
});

// Save generated diagram
router.post('/save', authMiddleware, async (req, res) => {
  try {
    const { type, prdContent, mermaidCode, title } = req.body;

    if (!type || !prdContent || !mermaidCode) {
      return res.status(400).json({ error: 'Type, PRD content, and Mermaid code are required' });
    }

    const diagram = new Diagram({
      userId: req.user._id,
      type,
      prdContent,
      mermaidCode,
      title: title || `${type.toUpperCase()} - ${new Date().toLocaleDateString()}`,
      createdAt: new Date(),
    });

    await diagram.save();
    res.json({ success: true, diagram });
  } catch (error) {
    console.error('Error saving diagram:', error);
    res.status(500).json({ error: 'Failed to save diagram' });
  }
});

// Get user's diagrams
router.get('/list', authMiddleware, async (req, res) => {
  try {
    const diagrams = await Diagram.find({ userId: req.user._id }).sort({ createdAt: -1 });
    res.json({ diagrams });
  } catch (error) {
    console.error('Error fetching diagrams:', error);
    res.status(500).json({ error: 'Failed to fetch diagrams' });
  }
});

// Get specific diagram
router.get('/:id', authMiddleware, async (req, res) => {
  try {
    const diagram = await Diagram.findOne({ _id: req.params.id, userId: req.user._id });
    
    if (!diagram) {
      return res.status(404).json({ error: 'Diagram not found' });
    }

    res.json({ diagram });
  } catch (error) {
    console.error('Error fetching diagram:', error);
    res.status(500).json({ error: 'Failed to fetch diagram' });
  }
});

// Delete diagram
router.delete('/:id', authMiddleware, async (req, res) => {
  try {
    const diagram = await Diagram.findOneAndDelete({ _id: req.params.id, userId: req.user._id });
    
    if (!diagram) {
      return res.status(404).json({ error: 'Diagram not found' });
    }

    res.json({ success: true, message: 'Diagram deleted successfully' });
  } catch (error) {
    console.error('Error deleting diagram:', error);
    res.status(500).json({ error: 'Failed to delete diagram' });
  }
});

// Generate realistic system design diagram using Gemini 2.5 Flash
router.post('/generate-realistic', authMiddleware, async (req, res) => {
  try {
    const { mermaidCode, diagramType } = req.body;

    if (!mermaidCode || !diagramType) {
      return res.status(400).json({ error: 'Mermaid code and diagram type are required' });
    }

    // Build prompt for realistic diagram generation using HTML/SVG
    const prompt = `
Based on this Mermaid ${diagramType.toUpperCase()} diagram, create a professional, realistic system design diagram as an HTML page with embedded SVG.

MERMAID DIAGRAM:
\`\`\`mermaid
${mermaidCode}
\`\`\`

Generate a complete standalone HTML page that displays a beautiful, production-quality system design diagram with:

1. **Layout**: Clean, professional layout similar to AWS or Google Cloud architecture diagrams
2. **Components**: Rounded rectangles with gradients for each service/component
3. **Colors**: 
   - Frontend/Client: Blue gradients (#4A90E2 to #357ABD)
   - Backend/API: Purple gradients (#7B68EE to #6A5ACD)
   - Database/Storage: Orange gradients (#FF9800 to #F57C00)
   - External Services: Green gradients (#4CAF50 to #388E3C)
   - Arrows: Gray with subtle shadows (#757575)
4. **Typography**: Clean sans-serif fonts (Inter or system fonts)
5. **Icons**: Use Unicode symbols or simple SVG icons
6. **Shadows**: Subtle drop shadows for depth
7. **Arrows**: Smooth, professional connection lines with arrow heads
8. **Labels**: Clear, readable text on connections

**CRITICAL**: Output a complete HTML page with:
- <!DOCTYPE html>
- Embedded CSS for styling
- SVG for the diagram (responsive, scalable)
- Professional color scheme
- No external dependencies
- Self-contained and ready to render

The HTML should be production-ready and look like a diagram from a professional technical blog or documentation site.

Output ONLY the complete HTML code, nothing else.
`;

    const systemInstruction = `You are an expert system design architect who creates beautiful, professional diagrams for technical documentation. You specialize in creating HTML/SVG diagrams that look modern and professional.`;

    // Call Gemini 2.5 Flash directly for realistic diagram generation
    const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
    if (!GEMINI_API_KEY) {
      return res.status(500).json({ error: 'Gemini API key not configured' });
    }

    const GEMINI_MODEL = 'gemini-2.0-flash-exp';
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${GEMINI_API_KEY}`;
    
    const requestBody = {
      contents: [
        {
          role: 'user',
          parts: [{ text: prompt }]
        }
      ],
      generationConfig: {
        temperature: 0.7, // Higher creativity for visual design
        maxOutputTokens: 8192,
      },
      systemInstruction: { parts: [{ text: systemInstruction }] }
    };

    const aiResponse = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody)
    });

    if (!aiResponse.ok) {
      const errorText = await aiResponse.text();
      console.error('Gemini API error:', errorText);
      return res.status(500).json({ error: 'Failed to generate realistic diagram', details: errorText });
    }

    const aiData = await aiResponse.json();
    let htmlContent = aiData?.candidates?.[0]?.content?.parts?.[0]?.text;

    if (!htmlContent) {
      return res.status(500).json({ error: 'No content generated from AI' });
    }

    // Extract HTML from code blocks if present
    const htmlMatch = htmlContent.match(/```html\n([\s\S]*?)\n```/i);
    if (htmlMatch) {
      htmlContent = htmlMatch[1];
    }

    // Create a data URL for the HTML content
    const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(htmlContent)}`;

    res.json({ 
      htmlContent,
      dataUrl
    });

  } catch (error) {
    console.error('Realistic diagram generation error:', error);
    res.status(500).json({ error: 'Internal server error', details: error.message });
  }
});

// Apply AI changes to existing diagram
router.post('/apply-ai-changes', authMiddleware, async (req, res) => {
  try {
    const { currentDiagram, userPrompt, diagramType, repoUrl } = req.body;

    if (!currentDiagram || !userPrompt || !diagramType) {
      return res.status(400).json({ error: 'Current diagram, user prompt, and diagram type are required' });
    }

    // Build the prompt for AI to modify the diagram
    const modificationPrompt = `
You are a senior software architect. You have an existing ${diagramType.toUpperCase()} diagram that needs to be modified.

CURRENT DIAGRAM:
\`\`\`mermaid
${currentDiagram}
\`\`\`

USER REQUEST:
${userPrompt}

${repoUrl ? `REPOSITORY CONTEXT: ${repoUrl}\n` : ''}

Instructions:
1. Analyze the current diagram and understand its structure
2. Apply the requested changes while maintaining the diagram's integrity
3. Keep existing elements that are not affected by the changes
4. Ensure the modified diagram follows proper Mermaid syntax
5. **CRITICAL SUBGRAPH RULES**:
   - ALWAYS use format: subgraph identifier[Display Label] ... end
   - Identifier MUST be alphanumeric_with_underscores (NO SPACES, NO HYPHENS)
   - CORRECT: subgraph Frontend_Layer[Frontend] ... end
   - WRONG: subgraph Frontend ... end

6. **OUTPUT ONLY** the complete modified Mermaid diagram code block
7. Do NOT add explanations, comments, or additional text
8. The diagram should be production-ready and render correctly

Output ONLY the Mermaid code block between \`\`\`mermaid and \`\`\`, with NO additional text.
`;

    // Get system instruction based on diagram type
    let systemInstruction = '';
    switch (diagramType) {
      case 'hld':
        systemInstruction = require('../prompts/diagram-generation/systemInstructions').HLD_SYSTEM_INSTRUCTION;
        break;
      case 'lld':
        systemInstruction = require('../prompts/diagram-generation/systemInstructions').LLD_SYSTEM_INSTRUCTION;
        break;
      case 'erd':
        systemInstruction = require('../prompts/diagram-generation/systemInstructions').ERD_SYSTEM_INSTRUCTION;
        break;
      default:
        systemInstruction = 'You are an expert software architect who creates and modifies system diagrams.';
    }

    // Call the internal /api/generate endpoint
    const PORT = process.env.PORT || 3000;
    const baseUrl = process.env.BASE_URL || `http://localhost:${PORT}`;
    
    const aiResponse = await fetch(`${baseUrl}/api/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        prompt: modificationPrompt,
        systemInstruction
      })
    });

    if (!aiResponse.ok) {
      const errorData = await aiResponse.json().catch(() => ({}));
      return res.status(500).json({ error: 'Failed to apply AI changes', details: errorData });
    }

    const aiData = await aiResponse.json();
    const content = aiData?.content;

    if (!content) {
      return res.status(500).json({ error: 'No content generated from AI' });
    }

    res.json({ content });
  } catch (error) {
    console.error('AI diagram editing error:', error);
    res.status(500).json({ error: 'Internal server error', details: error.message });
  }
});

module.exports = router;
