const express = require('express');
const puppeteer = require('puppeteer');
const path = require('path');

const app = express();
const PORT = 5001;

// 中间件
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// 全局浏览器实例（复用以加速后续请求）
let browserInstance = null;

async function getBrowser() {
  if (!browserInstance || !browserInstance.connected) {
    browserInstance = await puppeteer.launch({
      headless: 'new',
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
      ],
    });
  }
  return browserInstance;
}

/**
 * 从分享文本中提取即梦链接
 */
function extractJimengUrl(text) {
  // 匹配 https://jimeng.jianying.com/s/... 格式的短链接
  const shortRegex = /https?:\/\/jimeng\.jianying\.com\/s\/[^\s?]+(\?[^\s]*)?/gi;
  const shortMatches = text.match(shortRegex);
  if (shortMatches && shortMatches.length > 0) {
    let url = shortMatches[0].replace(/\s+.*$/, '');
    return url;
  }

  // 也支持完整URL
  const fullRegex = /https?:\/\/jimeng\.jianying\.com\/[^\s]+/gi;
  const fullMatches = text.match(fullRegex);
  if (fullMatches && fullMatches.length > 0) {
    return fullMatches[0].replace(/\s+.*$/, '');
  }

  return null;
}

/**
 * 使用 Puppeteer 抓取页面并提取提示词
 */
async function fetchPromptWithPuppeteer(url) {
  const browser = await getBrowser();
  const page = await browser.newPage();

  try {
    // 设置移动端UA（即梦是移动页面）
    await page.setUserAgent(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1'
    );
    await page.setViewport({ width: 375, height: 812 });

    // 访问URL
    await page.goto(url, {
      waitUntil: 'networkidle2',
      timeout: 30000,
    });

    // 等待 #description-show 元素出现
    await page.waitForSelector('#description-show', { timeout: 15000 });

    // 提取文本
    const prompt = await page.$eval('#description-show', (el) => el.textContent);

    return prompt ? prompt.trim() : null;
  } finally {
    await page.close();
  }
}

/**
 * API: 提取提示词
 */
app.post('/api/extract', async (req, res) => {
  try {
    const { text } = req.body;

    if (!text || !text.trim()) {
      return res.status(400).json({
        success: false,
        error: '请输入包含即梦链接的文本',
      });
    }

    // 提取URL
    const url = extractJimengUrl(text.trim());
    if (!url) {
      return res.status(400).json({
        success: false,
        error: '未能从文本中识别到即梦链接，请确认链接格式正确',
      });
    }

    // 使用 Puppeteer 抓取
    const prompt = await fetchPromptWithPuppeteer(url);

    if (!prompt) {
      return res.json({
        success: false,
        error: '页面已获取，但未找到提示词内容。可能页面加载时间过长或结构已变更。',
        url,
      });
    }

    // 处理HTML实体
    const cleanPrompt = prompt
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .trim();

    res.json({
      success: true,
      url,
      prompt: cleanPrompt,
    });
  } catch (err) {
    console.error('提取失败:', err.message);

    if (err.name === 'TimeoutError') {
      return res.status(500).json({
        success: false,
        error: '页面加载超时，请稍后重试',
      });
    }

    res.status(500).json({
      success: false,
      error: `提取失败: ${err.message}`,
    });
  }
});

// 优雅退出
process.on('SIGINT', async () => {
  if (browserInstance) {
    await browserInstance.close();
  }
  process.exit(0);
});

app.listen(PORT, () => {
  console.log(`🚀 即梦提示词提取工具已启动`);
  console.log(`📍 访问地址: http://localhost:${PORT}`);
});
