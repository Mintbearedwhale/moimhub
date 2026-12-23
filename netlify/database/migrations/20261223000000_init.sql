CREATE TABLE profiles(id text PRIMARY KEY, name text UNIQUE NOT NULL, links jsonb NOT NULL DEFAULT '{}');
CREATE TABLE meetups(id text PRIMARY KEY, host text NOT NULL, v int NOT NULL DEFAULT 1, data jsonb NOT NULL);
CREATE TABLE options(id int PRIMARY KEY, data jsonb NOT NULL);
