from flask import Flask
from pymongo import MongoClient

app - Flask (__name__)

client- MongoClient("mongodb+srv://A2nis:Nunk@8901@cluster0.177o0wc.mongodb.net/")
db - client["db1"]
collection - db1["usuarios"]