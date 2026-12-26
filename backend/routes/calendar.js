import express from 'express';
import { getDailyFortune, getSolarTerms } from '../controllers/calendar.controller.js';

const router = express.Router();

router.get('/jieqi', getSolarTerms);
router.get('/daily', getDailyFortune);

export default router;
