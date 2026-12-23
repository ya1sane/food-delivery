import pg from 'pg';
import express from 'express';
import { createApp } from './app.ts';

const { DATABASE_URL, JWT_SECRET, PORT = '3000' } = process.env;
if (!DATABASE_URL || !JWT_SECRET) throw new Error('DATABASE_URL and JWT_SECRET are required');
const app = createApp(new pg.Pool({ connectionString: DATABASE_URL }), JWT_SECRET);
app.use(express.static('web/dist'));
app.listen(Number(PORT));
