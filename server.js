const express = require('express');
const axios = require('axios');
const cors = require('cors');
const cheerio = require('cheerio');
const { translate } = require('google-translate-api-x');
const app = express();
const path = require('path');

app.use(cors());
app.use(express.static(path.join(__dirname, 'public')));

// Cache tin tức cơ bản
let cache = { data: null, time: 0 };
// Cache nội dung đã tóm tắt (để đỡ phải dịch lại)
let summaryCache = {}; 

const TIMEOUT = 5000; // 5s timeout cho việc crawl

app.get('/api/news', async (req, res) => {
    const now = Date.now();
    if (cache.data && (now - cache.time < 5 * 60 * 1000)) {
        return res.json(cache.data);
    }
    try {
        const topStoriesRes = await axios.get('https://hacker-news.firebaseio.com/v0/topstories.json');
        const topIds = topStoriesRes.data.slice(0, 30);
        
        const storyPromises = topIds.map(id => 
            axios.get(`https://hacker-news.firebaseio.com/v0/item/${id}.json`).then(r => r.data)
        );
        const stories = await Promise.all(storyPromises);

        const cleanStories = stories.map(s => ({
            id: s.id,
            title: s.title, // Giữ title gốc để client hiển thị tạm
            url: s.url,
            score: s.score,
            by: s.by,
            time: s.time,
            comments: s.descendants || 0
        })).filter(s => s.url); // Bỏ qua các bài không có link (Hiring, Ask HN)

        cache.data = cleanStories;
        cache.time = now;
        res.json(cleanStories);
    } catch (error) {
        res.status(500).json({ error: "Failed to fetch news" });
    }
});

// API mới: Phân tích & Dịch (Title + Summary)
app.get('/api/analyze', async (req, res) => {
    const { url, id, title } = req.query;
    if (!url) return res.status(400).json({ error: "No URL" });

    // Kiểm tra cache
    if (summaryCache[id]) return res.json(summaryCache[id]);

    try {
        // 1. Dịch tiêu đề trước (nhanh)
        const titleTrans = await translate(title, { to: 'vi' }).catch(() => ({ text: title }));
        
        // 2. Crawl nội dung để lấy tóm tắt
        let summaryText = "Không thể lấy nội dung.";
        try {
            const page = await axios.get(url, { 
                timeout: TIMEOUT,
                headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36' }
            });
            const $ = cheerio.load(page.data);
            
            // Lấy meta description hoặc đoạn p đầu tiên
            const metaDesc = $('meta[name="description"]').attr('content') || 
                             $('meta[property="og:description"]').attr('content');
            const firstP = $('p').first().text().trim();
            
            let rawSummary = metaDesc || firstP || title;
            if (rawSummary.length > 300) rawSummary = rawSummary.substring(0, 300) + "...";
            
            // Dịch tóm tắt
            const sumTrans = await translate(rawSummary, { to: 'vi' });
            summaryText = sumTrans.text;
        } catch (e) {
            summaryText = "Không thể truy cập trang gốc để tóm tắt.";
        }

        const result = {
            viTitle: titleTrans.text,
            viSummary: summaryText
        };

        summaryCache[id] = result; // Lưu cache
        res.json(result);

    } catch (error) {
        console.error(error);
        res.status(500).json({ error: "Analysis failed" });
    }
});

const PORT = 4000;
app.listen(PORT, () => {
    console.log(`Tech Radar AI running at http://localhost:${PORT}`);
});
